import {
  ListResourcesCallback,
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import type { Prediction } from "replicate";
import { replicate } from "../services/replicate.js";
import { firstOutputUrl, mimeFor, mimeFromUrl, urlToImage } from "../utils/image.js";
import { CONFIG } from "../config/index.js";
import { IMAGE_GENERATION_MODEL_IDS } from "../utils/model.js";
import { fetchAllPredictions } from "./fetchPredictions.js";

// Any allowlisted image model, plus a custom REPLICATE_IMAGE_MODEL_ID.
const IMAGE_MODELS = new Set<string>([
  ...IMAGE_GENERATION_MODEL_IDS,
  CONFIG.imageModelId,
]);

function imageMimeType(prediction: Prediction): string | undefined {
  const url = firstOutputUrl(prediction.output);
  if (url) return mimeFromUrl(url);
  const format = (prediction.input as { output_format?: unknown } | undefined)
    ?.output_format;
  return typeof format === "string" ? mimeFor(format) : undefined;
}

export const registerImageListResource = (server: McpServer) => {
  const list: ListResourcesCallback = async () => {
    const predictions = await fetchAllPredictions("images");
    return {
      resources: predictions
        .filter(
          (prediction) =>
            IMAGE_MODELS.has(prediction.model) &&
            prediction.status === "succeeded" &&
            !prediction.data_removed
        )
        .map((prediction) => ({
          uri: `images://${prediction.id}`,
          name: `Image ${prediction.id}`,
          mimeType: imageMimeType(prediction),
          description: `Generated image by ${prediction.model} with id ${prediction.id}`,
        })),
      nextCursor: undefined,
    };
  };

  server.registerResource(
    "images",
    new ResourceTemplate("images://{id}", {
      list,
    }),
    {
      title: "Generated images",
      description:
        "History of images generated on Replicate with any of the supported image models",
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

      const image = await urlToImage(url);

      return {
        contents: [
          {
            name: "image",
            uri: uri.href,
            blob: image.data,
            mimeType: image.mimeType,
          },
        ],
      };
    }
  );
};
