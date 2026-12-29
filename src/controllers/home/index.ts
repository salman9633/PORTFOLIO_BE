import { ApiError, controllerError, parseBody } from "../../utils/apiError.ts";
import type { RequestHandler } from "express";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { configEnv } from "../../config/env.ts";
import { pingDatabase } from "../../config/database.ts";
import {
  Visitor,
  Visit,
  ChatSession,
  ProviderUsage,
} from "../../models/index.ts";
import { resume } from "../../services/resume.service.ts";
import { getActivity } from "../../services/activity.service.ts";

const { COOKIE_SECRET } = configEnv;

/** Return independent personal and company feeds while retaining legacy GitHub fields. */
export const githubActivity: RequestHandler = async (_, res, next) => {
  try {
    const { personal, company, refreshing } = await getActivity();
    if (!personal && !company && refreshing) {
      res
        .set("Retry-After", "3")
        .status(202)
        .json({ personal, company, refreshing });
      return;
    }
    if (!personal && !company)
      throw new ApiError(
        503,
        "ACTIVITY_UNAVAILABLE",
        "Developer activity is temporarily unavailable. Try again in a minute.",
        60,
      );
    res.json({ ...personal, personal, company, refreshing });
  } catch (error) {
    next(
      controllerError(
        error,
        "ACTIVITY_FAILED",
        "Could not load Developer activity. Try again later.",
      ),
    );
  }
};

/** Check MongoDB connectivity and report whether chat has an active résumé. */
export const health: RequestHandler = async (_, res, next) => {
  try {
    await pingDatabase();
    res.json({ status: "ok", resumeReady: !!(await resume()) });
  } catch (error) {
    next(
      controllerError(
        error,
        "HEALTH_CHECK_FAILED",
        "The service is temporarily unavailable.",
      ),
    );
  }
};

/**
 * Update the browser’s last activity and count a visit on first use or after 30
 * minutes of inactivity.
 */
export const recordVisit: RequestHandler = async (req, res, next) => {
  try {
    const { path, referrer } = parseBody(
      z.object({
        path: z.string().max(512).default("/"),
        referrer: z.string().max(512).default(""),
      }),
      req.body ?? {},
    );
    const visitorId = res.locals.id,
      now = new Date();
    // Read the previous timestamp in the same operation that updates it, so concurrent
    // page loads see the latest activity.
    const old = await Visitor.findOneAndUpdate(
      { visitorId },
      {
        $set: {
          lastSeenAt: now,
          ipHash: createHmac("sha256", COOKIE_SECRET)
            .update(req.ip || "")
            .digest("hex"),
          ...res.locals.clientMetadata,
        },
        $setOnInsert: { firstSeenAt: now, isAnonymous: true },
      },
      { upsert: true, returnDocument: "before" },
    );
    const recorded =
      !old?.lastSeenAt || now.getTime() - old.lastSeenAt.getTime() >= 1800000;
    if (recorded) {
      await Visit.create({
        ...res.locals.clientMetadata,
        visitorId,
        visitedAt: now,
        path,
        referrer,
        isNewVisitor: !old?.lastSeenAt,
      });
      await Visitor.updateOne({ visitorId }, { $inc: { visitCount: 1 } });
    }
    res.json({ recorded });
  } catch (error) {
    next(
      controllerError(error, "VISIT_FAILED", "Could not record this visit."),
    );
  }
};

/**
 * Return visit totals, retained chat sessions and the 90 most recent daily provider
 * records for the admin dashboard.
 */
export const stats: RequestHandler = async (_, res, next) => {
  try {
    res.json({
      visits: await Visit.countDocuments(),
      uniqueVisitors: await Visitor.countDocuments({ visitCount: { $gt: 0 } }),
      sessions: await ChatSession.countDocuments(),
      usage: await ProviderUsage.find().sort({ date: -1 }).limit(90).lean(),
    });
  } catch (error) {
    next(
      controllerError(
        error,
        "STATS_FAILED",
        "Could not retrieve the portfolio statistics.",
      ),
    );
  }
};
