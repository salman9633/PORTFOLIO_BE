import { Router } from "express";
import homeRoutes from "./home/index.ts";
import chatbotRoutes from "./chatbot/index.ts";
const routes = Router();
routes.use(homeRoutes);
routes.use(chatbotRoutes);
export default routes;
