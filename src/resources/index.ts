import type { McpServer } from "@modelcontextprotocol/server";
import { registerImageListResource } from "./imageList.js";
import { registerPreditionListResource } from "./predictionList.js";
import { registerSvgListResource } from "./svgList.js";

export const registerAllResources = (server: McpServer) => {
  registerImageListResource(server);
  registerPreditionListResource(server);
  registerSvgListResource(server);
};
