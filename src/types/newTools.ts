import { z } from "zod";
import { runReplicateModelSchema } from "./index.js";

// search_models -------------------------------------------------------------

const searchModelsShape = {
  query: z
    .string()
    .min(1)
    .describe(
      "What you are looking for, in plain words, e.g. 'background removal' or 'upscale photo'"
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe("Maximum number of models to return (1-50)"),
};
export const searchModelsSchema = z.object(searchModelsShape);
export type SearchModelsParams = z.infer<typeof searchModelsSchema>;

const searchModelsOutputShape = {
  query: z.string().describe("Query that was searched"),
  models: z
    .array(
      z.object({
        model: z
          .string()
          .describe(
            "'owner/name' reference; pass it to get_model_schema or run_replicate_model"
          ),
        description: z.string().optional(),
        run_count: z.number().optional(),
        tags: z.array(z.string()).optional(),
        url: z.string().optional(),
      })
    )
    .describe("Matching models, best match first"),
  collections: z
    .array(
      z.object({
        slug: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
      })
    )
    .describe("Replicate collections that match the query"),
};
export const searchModelsOutputSchema = z.object(searchModelsOutputShape);
export type SearchModelsOutput = z.infer<typeof searchModelsOutputSchema>;

// cancel_prediction ---------------------------------------------------------

const cancelPredictionShape = {
  predictionId: z.string().min(1).describe("ID of the prediction to cancel"),
};
export const cancelPredictionSchema = z.object(cancelPredictionShape);
export type CancelPredictionParams = z.infer<typeof cancelPredictionSchema>;

const cancelPredictionOutputShape = {
  id: z.string().describe("Prediction ID"),
  status: z
    .string()
    .describe(
      "Status after the cancel request: 'canceled', or the final status if it had already finished"
    ),
  model: z.string().optional(),
};
export const cancelPredictionOutputSchema = z.object(
  cancelPredictionOutputShape
);

// edit_image ----------------------------------------------------------------

const editImageShape = {
  prompt: z
    .string()
    .min(1)
    .describe(
      "Edit instruction, e.g. 'make the sky stormy' or 'replace the text with HELLO'"
    ),
  image: z
    .string()
    .regex(/^(https:\/\/|data:image\/|file:\/\/\S+$)/, {
      message:
        "image must be an https:// URL, a data:image/... URL or a file:// path",
    })
    .describe(
      "Image to edit: a public https URL (e.g. a previous generate_image result), a data:image/...;base64 URL, or file://<path> (spaces as %20) for a local file inside REPLICATE_INPUT_DIR (rejected when the server does not set it)"
    ),
  model_id: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Optional editing model id (allowlist only); omit to use the server's default editing model"
    ),
  aspect_ratio: z
    .string()
    .optional()
    .describe(
      "Output aspect ratio, e.g. 'match_input_image', '1:1', '16:9'. Omit to use the model's default"
    ),
  output_format: z
    .enum(["webp", "jpg", "png"])
    .optional()
    .describe("Output image format. Omit to use the model's default"),
  seed: z
    .number()
    .int()
    .optional()
    .describe("Random seed. Set for reproducible edits"),
  safety_tolerance: z
    .number()
    .int()
    .min(0)
    .max(6)
    .optional()
    .describe(
      "Safety tolerance, 0 is most strict. Not every model accepts the full range"
    ),
  support_image_mcp_response_type: z
    .boolean()
    .default(true)
    .describe(
      "Disable if the image type is not supported in the client response"
    ),
};
export const editImageSchema = z.object(editImageShape);
export type EditImageParams = z.infer<typeof editImageSchema>;

const editImageOutputShape = {
  url: z.string().url().describe("Public Replicate URL for the edited image"),
  prompt: z.string().describe("Edit instruction that was used"),
  model: z.string().describe("Replicate model that performed the edit"),
  image_field: z
    .string()
    .describe("Model input field the source image was sent as"),
  format: z.string().optional().describe("Requested output format, if set"),
  aspect_ratio: z.string().optional().describe("Requested aspect ratio, if set"),
  seed: z.number().int().optional().describe("Seed used, if set"),
  ignored_options: z
    .array(z.string())
    .optional()
    .describe("Options that were not sent because the model does not accept them"),
  saved_path: z
    .string()
    .optional()
    .describe("Absolute local path of the saved copy, when REPLICATE_OUTPUT_DIR is set"),
};
export const editImageOutputSchema = z.object(editImageOutputShape);

// start_prediction ----------------------------------------------------------

const startPredictionShape = {
  // Same model reference and input rules as run_replicate_model.
  model: runReplicateModelSchema.shape.model,
  input: runReplicateModelSchema.shape.input,
};
export const startPredictionSchema = z.object(startPredictionShape);
export type StartPredictionParams = z.infer<typeof startPredictionSchema>;

const startPredictionOutputShape = {
  id: z.string().describe("Prediction ID; pass it to get_prediction"),
  status: z
    .string()
    .describe("Status right after creation, usually 'starting'"),
  model: z.string().optional(),
  created_at: z.string().optional(),
};
export const startPredictionOutputSchema = z.object(startPredictionOutputShape);
