import {
  createPredictionSchema,
  getPredictionSchema,
  getModelSchemaSchema,
  imageGenerationOutputSchema,
  imageGenerationSchema,
  imageVariantsGenerationOutputSchema,
  imageVariantsGenerationSchema,
  multiImageGenerationOutputSchema,
  multiImageGenerationSchema,
  predictionListSchema,
  runModelSchema,
  runReplicateModelSchema,
  svgGenerationOutputSchema,
  svgGenerationSchema,
} from "../types/index.js";

import type { McpServer } from "@modelcontextprotocol/server";
import { registerCreatePredictionTool } from "./createPrediction.js";
import { registerGetPredictionTool } from "./getPrediction.js";
import { registerGenerateImageTool } from "./generateImage.js";
import { registerPredictionListTool } from "./predictionList.js";
import { registerGenerateSvgTool } from "./generateSVG.js";
import { registerGenerateMultipleImagesTool } from "./generateMultipleImages.js";
import { registerGenerateImageVariantsTool } from "./generateImageVariants.js";
import { registerRunModelTool } from "./runModel.js";
import { registerRunReplicateModelTool } from "./runReplicateModel.js";
import { registerGetModelSchemaTool } from "./getModelSchema.js";

const externalWriteAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: true,
};

const externalReadAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  destructiveHint: false,
  openWorldHint: true,
};

export const registerAllTools = (server: McpServer) => {
  server.registerTool(
    "generate_image",
    {
      title: "Generate Image",
      description:
        "Generate an image from a text prompt on Replicate. Uses the server's default image model (black-forest-labs/flux-schnell unless REPLICATE_IMAGE_MODEL_ID is set); pass model_id to use another allowlisted image model.",
      inputSchema: imageGenerationSchema,
      outputSchema: imageGenerationOutputSchema,
      annotations: externalWriteAnnotations,
    },
    registerGenerateImageTool
  );
  server.registerTool(
    "generate_multiple_images",
    {
      title: "Generate Multiple Images",
      description:
        "Generate multiple images from an array of prompts on Replicate, one image per prompt. Uses the server's default image model (black-forest-labs/flux-schnell unless REPLICATE_IMAGE_MODEL_ID is set); pass model_id to use another allowlisted image model.",
      inputSchema: multiImageGenerationSchema,
      outputSchema: multiImageGenerationOutputSchema,
      annotations: externalWriteAnnotations,
    },
    registerGenerateMultipleImagesTool
  );
  server.registerTool(
    "generate_image_variants",
    {
      title: "Generate Image Variants",
      description:
        "Generate multiple variants of the same image from a single prompt on Replicate. Uses the server's default image model unless model_id names another allowlisted image model.",
      inputSchema: imageVariantsGenerationSchema,
      outputSchema: imageVariantsGenerationOutputSchema,
      annotations: externalWriteAnnotations,
    },
    registerGenerateImageVariantsTool
  );
  server.registerTool(
    "generate_svg",
    {
      title: "Generate SVG",
      description:
        "Generate an SVG from a text prompt on Replicate with the server's SVG model (recraft-ai/recraft-v3-svg unless REPLICATE_SVG_MODEL_ID is set)",
      inputSchema: svgGenerationSchema,
      outputSchema: svgGenerationOutputSchema,
      annotations: externalWriteAnnotations,
    },
    registerGenerateSvgTool
  );
  server.registerTool(
    "get_prediction",
    {
      title: "Get Prediction",
      description:
        "Get a prediction by ID: the raw prediction JSON, then its status, output URLs (one per line) or error, and timing in plain words. Use it to follow up on start_prediction, or on a run_replicate_model / create_prediction call that returned an id. With REPLICATE_OUTPUT_DIR set, a finished prediction's files are saved there once.",
      inputSchema: getPredictionSchema,
      annotations: externalReadAnnotations,
    },
    registerGetPredictionTool
  );
  server.registerTool(
    "create_prediction",
    {
      title: "Create Prediction",
      description:
        "Create an image prediction on Replicate (default image model, or model_id) and poll for up to about 50 seconds. If it has not finished by then, returns the prediction id and status; call get_prediction with that id to follow it up.",
      inputSchema: createPredictionSchema,
      annotations: externalWriteAnnotations,
    },
    registerCreatePredictionTool
  );
  server.registerTool(
    "prediction_list",
    {
      title: "List Predictions",
      description:
        "List the most recent predictions on this Replicate account (up to limit), newest first, and say whether more exist",
      inputSchema: predictionListSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    registerPredictionListTool
  );
  server.registerTool(
    "run_model",
    {
      title: "Run whitelisted Replicate model",
      description:
        "Run a model from this server's built-in, fixed allowlist (its image, SVG, video and image-restore models) with a raw input payload sent unchanged. Unlike run_replicate_model, it ignores REPLICATE_MODEL_ALLOWLIST and cannot run models outside that built-in list; use run_replicate_model to run any Replicate model (optionally restricted by REPLICATE_MODEL_ALLOWLIST).",
      inputSchema: runModelSchema,
      annotations: externalWriteAnnotations,
    },
    registerRunModelTool
  );
  server.registerTool(
    "run_replicate_model",
    {
      title: "Run any Replicate model",
      description:
        "Run any model hosted on Replicate by its 'owner/name[:version]' reference. Without a version, official models run as-is and other models run on their latest version (named in the result). Call get_model_schema first if you don't know the input shape. " +
        "If the model has not finished within the server's wait limit (REPLICATE_MAX_WAIT_SECONDS, default 50 s), it returns the prediction id instead of the output and the prediction keeps running: call get_prediction with that id. For runs you expect to be long (video, music), use start_prediction.",
      inputSchema: runReplicateModelSchema,
      annotations: externalWriteAnnotations,
    },
    registerRunReplicateModelTool
  );
  server.registerTool(
    "get_model_schema",
    {
      title: "Get Replicate model schema",
      description:
        "Fetch the OpenAPI input schema and description for a Replicate model so you know what parameters to pass to run_replicate_model.",
      inputSchema: getModelSchemaSchema,
      annotations: externalReadAnnotations,
    },
    registerGetModelSchemaTool
  );
  registerNewTools(server);
};

const registerNewTools = (server: McpServer) => {
  server.registerTool(
    "search_models",
    {
      title: "Search Replicate models",
      description:
        "Search public Replicate models by what they do (e.g. 'remove background', 'upscale'). Returns 'owner/name' references to pass to get_model_schema and run_replicate_model.",
      inputSchema: searchModelsSchema,
      outputSchema: searchModelsOutputSchema,
      annotations: externalReadAnnotations,
    },
    registerSearchModelsTool
  );
  server.registerTool(
    "cancel_prediction",
    {
      title: "Cancel Prediction",
      description:
        "Cancel a running Replicate prediction by ID and return its resulting status. A prediction that already finished is left as it is.",
      inputSchema: cancelPredictionSchema,
      outputSchema: cancelPredictionOutputSchema,
      annotations: {
        readOnlyHint: false,
        // Stops work that cannot be resumed; cancelling twice is harmless.
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    registerCancelPredictionTool
  );
  server.registerTool(
    "edit_image",
    {
      title: "Edit Image",
      description:
        "Edit an existing image (https or data: URL) with a text instruction using an image-editing model (default Flux Kontext Pro).",
      inputSchema: editImageSchema,
      outputSchema: editImageOutputSchema,
      annotations: externalWriteAnnotations,
    },
    registerEditImageTool
  );
  server.registerTool(
    "start_prediction",
    {
      title: "Start Prediction",
      description:
        "Start any Replicate model ('owner/name[:version]') and return its prediction id at once, without waiting for the output. Use it for long runs (video, music, large models, cold starts) that would outlast the tool call; then call get_prediction with the id until it has finished.",
      inputSchema: startPredictionSchema,
      outputSchema: startPredictionOutputSchema,
      annotations: externalWriteAnnotations,
    },
    registerStartPredictionTool
  );
};

import {
  cancelPredictionOutputSchema,
  cancelPredictionSchema,
  editImageOutputSchema,
  editImageSchema,
  searchModelsOutputSchema,
  searchModelsSchema,
  startPredictionOutputSchema,
  startPredictionSchema,
} from "../types/newTools.js";
import { registerSearchModelsTool } from "./searchModels.js";
import { registerCancelPredictionTool } from "./cancelPrediction.js";
import { registerEditImageTool } from "./editImage.js";
import { registerStartPredictionTool } from "./startPrediction.js";
