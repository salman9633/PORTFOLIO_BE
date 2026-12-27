import { Router } from "express";
import { homeController } from "../../controllers/index.ts";
const homeRoutes = Router();
homeRoutes.get("/health", homeController.health);
homeRoutes.get("/api/github/activity", homeController.githubActivity);
homeRoutes.post("/api/visit", homeController.recordVisit);
homeRoutes.get("/admin/stats", homeController.stats);
export default homeRoutes;
