import { ApiError, controllerError, parseBody } from "../../utils/apiError.ts";
import type { RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  Visitor,
  ChatSession,
  ChatMessage,
  Answer,
} from "../../models/index.ts";
import { indexResume, resume } from "../../services/resume.service.ts";
import { choices, generate, local } from "../../services/providers.service.ts";
import { hash } from "../../utils/commonFunctions.ts";
import type { Message } from "../../utils/types/index.ts";
import { localAnswer } from "../../utils/localAnswer.ts";
const field = z.string().trim().max(100).default("");

function offline() {
  return new ApiError(
    503,
    "UNAVAILABLE",
    "Chat is temporarily unavailable. Try again in a minute.",
    60,
  );
}

/**
 * Report whether chat has both an indexed résumé and an eligible answer source without
 * making a paid request.
 */
export const status: RequestHandler = async (_, res, next) => {
  try {
    const online = !!(await resume()) && (await choices()).length > 0;
    res.json({
      online,
      status: online ? "online" : "offline",
      mode: local ? "local" : "ai",
    });
  } catch (error) {
    next(
      controllerError(
        error,
        "CHAT_STATUS_FAILED",
        "Could not check chat availability. Try again.",
      ),
    );
  }
};

/**
 * Save onboarding details, clearing prior profile fields for anonymous visitors, and
 * open a session with the preferred provider.
 */
export const start: RequestHandler = async (req, res, next) => {
  try {
    const info = parseBody(
      z.object({
        name: field,
        email: z
          .string()
          .trim()
          .max(254)
          .pipe(z.union([z.email(), z.literal("")]))
          .optional(),
        company: field,
        position: field,
        purpose: field,
        isAnonymous: z.boolean().optional(),
      }),
      req.body,
    );
    const [p] = await choices();
    if (!p || !(await resume())) throw offline();
    const visitorId = res.locals.id,
      now = new Date();
    const profile =
      info.isAnonymous || !info.name
        ? {
            name: "",
            email: "",
            company: "",
            position: "",
            purpose: "",
            isAnonymous: true,
          }
        : { ...info, isAnonymous: false };
    await Visitor.updateOne(
      { visitorId },
      {
        $set: profile,
        $setOnInsert: { firstSeenAt: now, ...res.locals.clientMetadata },
      },
      { upsert: true },
    );
    await ChatSession.create({
      visitorId,
      sessionId: randomUUID(),
      provider: p.provider,
      model: p.model,
      startedAt: now,
      lastMessageAt: now,
      messageCount: 0,
    });
    res.json({ status: "started" });
  } catch (error) {
    next(
      controllerError(
        error,
        "CHAT_START_FAILED",
        "Could not start the chat. Please try again.",
      ),
    );
  }
};

/**
 * Find the visitor’s newest session. Enforce the inactivity cutoff even before MongoDB
 * removes expired sessions.
 */
async function latest(visitorId: string) {
  try {
    return await ChatSession.findOne(
      {
        visitorId,
        lastMessageAt: { $gt: new Date(Date.now() - 90 * 86400000) },
      },
      null,
      { sort: { startedAt: -1, _id: -1 } },
    );
  } catch (error) {
    throw controllerError(
      error,
      "SESSION_LOOKUP_FAILED",
      "Could not retrieve your chat session. Please try again.",
    );
  }
}

/**
 * Fetch the newest messages first for efficient limiting, then return only role and
 * content in conversation order.
 */
async function history(sessionId: string, limit: number) {
  try {
    const rows = await ChatMessage.find({
      sessionId,
      createdAt: { $gt: new Date(Date.now() - 90 * 86400000) },
    })
      .sort({ seq: -1 })
      .limit(limit)
      .lean();
    return rows
      .reverse()
      .map(({ role, content }): Message => ({ role, content }));
  } catch (error) {
    throw controllerError(
      error,
      "HISTORY_FAILED",
      "Could not load your previous messages. Please try again.",
    );
  }
}

/**
 * Restore up to 40 messages for the signed visitor, or return an empty conversation on
 * a first visit.
 */
export const getHistory: RequestHandler = async (_, res, next) => {
  try {
    const session = res.locals.id && (await latest(res.locals.id));
    res.json({ messages: session ? await history(session.sessionId, 40) : [] });
  } catch (error) {
    next(
      controllerError(
        error,
        "HISTORY_FAILED",
        "Could not load your previous messages. Please try again.",
      ),
    );
  }
};

/**
 * Stream a reply from the cache, local résumé or AI provider, then store both messages
 * and update session usage.
 */
export const sendMessage: RequestHandler = async (req, res, next) => {
  try {
    const { message } = parseBody(
      z.object({ message: z.string().trim().min(1).max(500) }),
      req.body,
    );
    const session = await latest(res.locals.id);
    if (!session)
      throw new ApiError(
        409,
        "SESSION_EXPIRED",
        "Your chat session has expired. Start a new chat.",
      );
    const ctx = await resume();
    if (!ctx) throw offline();
    const { sessionId, messageCount } = session;
    // Match the expected message count to reject stale writes. The lease expires if the
    // worker stops mid-reply.
    const lock = await ChatSession.updateOne(
      {
        _id: session._id,
        messageCount,
        $or: [
          { busyUntil: { $exists: false } },
          { busyUntil: { $lt: new Date() } },
        ],
      },
      { $set: { busyUntil: new Date(Date.now() + 120000) } },
    );
    if (!lock.modifiedCount)
      throw new ApiError(
        409,
        "CHAT_BUSY",
        "A reply is already in progress. Wait for it to finish before sending another message.",
      );
    try {
      // Delay SSE headers until the first chunk so a failure before streaming can still
      // return an HTTP error.
      const emit = (delta: string) => {
        if (!res.headersSent)
          res.set({
            "Content-Type": "text/event-stream; charset=utf-8",
            "X-Accel-Buffering": "no",
          });
        res.write("data: " + JSON.stringify({ delta }) + "\n\n");
      };
      const previous = await history(sessionId, 12);
      const key = hash(
        JSON.stringify([ctx.version, local, message.toLowerCase()]),
      );
      // Only share replies to fixed opening questions. Follow-up answers may contain
      // private conversation details.
      const reusable =
        !previous.length &&
        [
          "what are his skills?",
          "show me his projects",
          "where has he worked?",
        ].includes(message.toLowerCase());
      const hit =
        reusable &&
        (await Answer.findOne({
          key,
          createdAt: { $gt: new Date(Date.now() - 86400000) },
        }));
      let answer;
      if (local || hit) {
        const text = hit ? hit.text : localAnswer(ctx.facts, message);
        answer = {
          text,
          provider: session.provider,
          model: session.model,
          input: 0,
          output: 0,
        };
        emit(text);
      } else {
        answer = await generate(
          session.provider,
          ctx.toonText,
          [
            ...previous.map((m) => ({
              ...m,
              content: m.content.slice(0, 500),
            })),
            { role: "user", content: message },
          ],
          emit,
        );
        if (!answer) throw offline();
        if (reusable)
          await Answer.updateOne(
            { key },
            { $set: { text: answer.text, createdAt: new Date() } },
            { upsert: true },
          );
      }
      const { text, provider, model, input, output } = answer,
        createdAt = new Date();
      // Consecutive sequence numbers preserve turn order even though both messages share
      // a timestamp.
      await ChatMessage.insertMany([
        {
          sessionId,
          seq: messageCount,
          role: "user",
          content: message,
          createdAt,
        },
        {
          sessionId,
          seq: messageCount + 1,
          role: "assistant",
          content: text,
          createdAt,
          provider,
          model,
          inputTokens: input,
          outputTokens: output,
        },
      ]);
      await ChatSession.updateOne(
        { _id: session._id },
        {
          $set: { lastMessageAt: createdAt, provider, model },
          $inc: { messageCount: 2, inputTokens: input, outputTokens: output },
        },
      );
      res.end("data: [DONE]\n\n");
    } finally {
      await ChatSession.updateOne(
        { _id: session._id },
        { $unset: { busyUntil: "" } },
      );
    }
  } catch (error) {
    next(
      controllerError(
        error,
        "MESSAGE_FAILED",
        "Could not complete your reply. Please try again.",
      ),
    );
  }
};

/**
 * Request a fresh résumé build from the protected admin endpoint and return its
 * version.
 */
export const reindex: RequestHandler = async (_, res, next) => {
  try {
    res.json({ version: await indexResume(true) });
  } catch (error) {
    next(
      controllerError(
        error,
        "REINDEX_FAILED",
        "Could not index the resume. Check the configured PDF and try again.",
      ),
    );
  }
};
