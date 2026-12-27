import { Router } from "express";
import { chatbotController } from "../../controllers/index.ts";
import { requireVisitor } from "../../middleware/security.ts";
import {
  startLimit,
  messageLimit,
  visitorLimits,
} from "../../middleware/rateLimits.ts";
const chatbotRoutes = Router();
chatbotRoutes.get("/api/chat/status", chatbotController.status);
chatbotRoutes.post("/api/chat/start", startLimit, chatbotController.start);
chatbotRoutes.get("/api/chat/history", chatbotController.getHistory);
chatbotRoutes.post(
  "/api/chat/message",
  messageLimit,
  requireVisitor,
  ...visitorLimits,
  chatbotController.sendMessage,
);
chatbotRoutes.post("/admin/resume/reindex", chatbotController.reindex);
export default chatbotRoutes;
