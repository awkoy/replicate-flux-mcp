import {
  ListResourcesCallback,
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import { replicate } from "../services/replicate.js";
import { firstOutputUrl, urlToSvg } from "../utils/image.js";
import { CONFIG } from "../config/index.js";
import { SVG_GENERATION_MODEL_IDS } from "../utils/model.js";
import { fetchAllPredictions } from "./fetchPredictions.js";

// Any allowlisted SVG model, plus a custom REPLICATE_SVG_MODEL_ID.
const SVG_MODELS = new Set<string>([
  ...SVG_GENERATION_MODEL_IDS,
  CONFIG.svgModelId,
]);

export const registerSvgListResource = (server: McpServer) => {
  const list: ListResourcesCallback = async () => {
    const predictions = await fetchAllPredictions("svglist");
    return {
      resources: predictions
        .filter(
          (prediction) =>
            SVG_MODELS.has(prediction.model) &&
            prediction.status === "succeeded" &&
            !prediction.data_removed
        )
        .map((prediction) => ({
          uri: `svglist://${prediction.id}`,
          name: `SVG ${prediction.id}`,
          mimeType: "image/svg+xml",
          description: `Generated image by ${prediction.model} with id ${prediction.id}`,
        })),
      nextCursor: undefined,
    };
  };

  server.registerResource(
    "svglist",
    new ResourceTemplate("svglist://{id}", {
      list,
    }),
    {
      title: "Generated SVGs",
      description:
        "History of SVGs generated on Replicate with the supported SVG models",
      mimeType: "image/svg+xml",
    },
    async (uri, { id }) => {
      const prediction = await replicate.predictions.get(id as string);

      const url = firstOutputUrl(prediction.output);
      if (!url) {
        return {
          contents: [
            {
              name: "Not Found!",
              uri: uri.href,
              text: `Data has been removed by Replicate automatically after an hour, by default. You have to save your own copies before it is removed.`,
              mimeType: "text/plain",
            },
          ],
        };
      }

      const svg = await urlToSvg(url);

      return {
        contents: [
          {
            name: "svglist",
            uri: uri.href,
            text: svg,
            mimeType: "image/svg+xml",
          },
        ],
      };
    }
  );
};
