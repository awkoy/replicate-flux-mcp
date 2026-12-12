import { z } from "zod";
import { IMAGE_GENERATION_MODEL_IDS } from "../utils/model.js";

const imageModelIdParam = {
  model_id: z
    .string()
    .min(1)
    .optional()
    .describe(
      `Optional Replicate image model id. Defaults to REPLICATE_IMAGE_MODEL_ID, else black-forest-labs/flux-schnell. Allowed: ${IMAGE_GENERATION_MODEL_IDS.join(
        ", "
      )}. The other parameters are flux-schnell's; for any other model, parameters it does not declare (or values outside its allowed range) are left out and the model's own defaults apply.`
    ),
};

const supportImageResponseParam = {
  support_image_mcp_response_type: z
    .boolean()
    .default(true)
    .describe(
      "Disable if the image type is not supported in the client response"
    ),
};

const sharedImageParams = {
  seed: z
    .number()
    .int()
    .optional()
    .describe("Random seed. Set for reproducible generation"),
  go_fast: z
    .boolean()
    .default(true)
    .describe(
      "Run faster predictions with model optimized for speed (currently fp8 quantized); disable to run in original bf16"
    ),
  megapixels: z
    .enum(["1", "0.25"])
    .default("1")
    .describe("Approximate number of megapixels for generated image"),
  aspect_ratio: z
    .enum([
      "1:1",
      "16:9",
      "21:9",
      "3:2",
      "2:3",
      "4:5",
      "5:4",
      "3:4",
      "4:3",
      "9:16",
      "9:21",
    ])
    .default("1:1")
    .describe("Aspect ratio for the generated image"),
  output_format: z
    .enum(["webp", "jpg", "png"])
    .default("webp")
    .describe("Format of the output images"),
  output_quality: z
    .number()
    .int()
    .min(0)
    .max(100)
    .default(80)
    .describe(
      "Quality when saving the output images, from 0 to 100. 100 is best quality, 0 is lowest quality. Not relevant for .png outputs"
    ),
  num_inference_steps: z
    .number()
    .int()
    .min(1)
    .max(4)
    .default(4)
    .describe(
      "Number of denoising steps. 4 is recommended, and lower number of steps produce lower quality outputs, faster."
    ),
  disable_safety_checker: z
    .boolean()
    .default(false)
    .describe("Disable safety checker for generated images."),
};

const createPredictionShape = {
  prompt: z.string().min(1).describe("Prompt for generated image"),
  ...imageModelIdParam,
  num_outputs: z
    .number()
    .int()
    .min(1)
    .max(4)
    .default(1)
    .describe("Number of outputs to generate"),
  ...sharedImageParams,
};
export const createPredictionSchema = z.object(createPredictionShape);
export type CreatePredictionParams = z.infer<
  typeof createPredictionSchema
>;

const imageGenerationShape = {
  ...createPredictionShape,
  ...supportImageResponseParam,
};
export const imageGenerationSchema = z.object(imageGenerationShape);
export type ImageGenerationParams = z.infer<typeof imageGenerationSchema>;

const imageGenerationOutputShape = {
  url: z.string().url().describe("Public Replicate URL for the generated image"),
  prompt: z.string().describe("Prompt that was used"),
  format: z.enum(["webp", "jpg", "png"]).describe("Output image format"),
  aspect_ratio: z.string().describe("Aspect ratio of the generated image"),
  seed: z.number().int().optional().describe("Seed used for generation, if set"),
  saved_path: z.string().optional().describe("Absolute local path of the saved copy, when REPLICATE_OUTPUT_DIR is set"),
  urls: z
    .array(z.string().url())
    .optional()
    .describe("Every image URL, first one included; present only when the model returned more than one image (num_outputs > 1)"),
};
export const imageGenerationOutputSchema = z.object(imageGenerationOutputShape);

const svgGenerationShape = {
  prompt: z.string().min(1).describe("Prompt for generated SVG"),
  size: z
    .enum([
      "1024x1024",
      "1365x1024",
      "1024x1365",
      "1536x1024",
      "1024x1536",
      "1820x1024",
      "1024x1820",
      "1024x2048",
      "2048x1024",
      "1434x1024",
      "1024x1434",
      "1024x1280",
      "1280x1024",
      "1024x1707",
      "1707x1024",
    ])
    .default("1024x1024")
    .describe("Size of the generated SVG"),
  style: z
    .enum(["any", "engraving", "line_art", "line_circuit", "linocut"])
    .default("any")
    .describe("Style of the generated image."),
};
export const svgGenerationSchema = z.object(svgGenerationShape);
export type SvgGenerationParams = z.infer<typeof svgGenerationSchema>;

const svgGenerationOutputShape = {
  url: z.string().url().describe("Public Replicate URL for the generated SVG"),
  prompt: z.string().describe("Prompt that was used"),
  size: z.string().describe("Size of the generated SVG"),
  style: z.string().describe("Style used to render the SVG"),
  svg: z.string().optional().describe("Inline SVG markup, if fetched successfully"),
  saved_path: z.string().optional().describe("Absolute local path of the saved copy, when REPLICATE_OUTPUT_DIR is set"),
};
export const svgGenerationOutputSchema = z.object(svgGenerationOutputShape);

const predictionListShape = {
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50)
    .describe("Maximum number of predictions to return"),
};
export const predictionListSchema = z.object(predictionListShape);
export type PredictionListParams = z.infer<typeof predictionListSchema>;

const getPredictionShape = {
  predictionId: z.string().min(1).describe("ID of the prediction to retrieve"),
};
export const getPredictionSchema = z.object(getPredictionShape);
export type GetPredictionParams = z.infer<typeof getPredictionSchema>;

const multiImageGenerationShape = {
  prompts: z
    .array(z.string().min(1))
    .min(1)
    .max(10)
    .describe("Array of text descriptions for the images to generate"),
  ...imageModelIdParam,
  ...sharedImageParams,
  ...supportImageResponseParam,
};
export const multiImageGenerationSchema = z.object(multiImageGenerationShape);
export type MultiImageGenerationParams = z.infer<
  typeof multiImageGenerationSchema
>;

const multiImageGenerationOutputShape = {
  images: z
    .array(
      z.object({
        url: z.string().url(),
        prompt: z.string(),
        saved_path: z.string().optional().describe("Absolute local path of the saved copy, when REPLICATE_OUTPUT_DIR is set"),
      })
    )
    .describe("Generated images paired with their source prompt"),
  format: z.enum(["webp", "jpg", "png"]).describe("Output image format"),
  aspect_ratio: z.string().describe("Aspect ratio of the generated images"),
};
export const multiImageGenerationOutputSchema = z.object(multiImageGenerationOutputShape);

const runReplicateModelShape = {
  model: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+(:[\w.-]+)?$/)
    .describe(
      "Replicate model reference in 'owner/name' or 'owner/name:version' form, e.g. 'stability-ai/sdxl' or 'black-forest-labs/flux-1.1-pro:abc123'"
    ),
  input: z
    .record(z.string(), z.unknown())
    .describe(
      "Model input parameters. Call get_model_schema first if you don't know the shape. " +
        "A file input takes an https:// or data: URL, or file://<path> (the whole value, spaces as %20) for a local file inside REPLICATE_INPUT_DIR; when the server does not set REPLICATE_INPUT_DIR such a value is rejected instead of being sent as text."
    ),
  prefer_wait: z
    .number()
    .int()
    .min(1)
    .max(60)
    .default(60)
    .describe("Seconds to hold the connection open waiting for sync output."),
  return_as: z
    .enum(["url", "base64", "both"])
    .default("url")
    .describe(
      "How to return file outputs. 'base64' embeds inline for clients that render images; 'url' returns a link."
    ),
};
export const runReplicateModelSchema = z.object(runReplicateModelShape);
export type RunReplicateModelParams = z.infer<
  typeof runReplicateModelSchema
>;

const getModelSchemaShape = {
  model: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .describe("Replicate model reference in 'owner/name' form."),
};
export const getModelSchemaSchema = z.object(getModelSchemaShape);
export type GetModelSchemaParams = z.infer<typeof getModelSchemaSchema>;

const imageVariantsGenerationShape = {
  prompt: z
    .string()
    .min(1)
    .describe("Text description for the image to generate variants of"),
  ...imageModelIdParam,
  num_variants: z
    .number()
    .int()
    .min(2)
    .max(10)
    .default(4)
    .describe("Number of image variants to generate (2-10)"),
  prompt_variations: z
    .array(z.string())
    .optional()
    .describe(
      "Optional list of prompt modifiers to apply to variants (e.g., ['in watercolor style', 'in oil painting style']). If provided, these will be used instead of random seeds."
    ),
  variation_mode: z
    .enum(["append", "replace"])
    .default("append")
    .describe(
      "How to apply prompt variations: 'append' adds to the base prompt, 'replace' uses variations as standalone prompts"
    ),
  ...sharedImageParams,
  seed: z
    .number()
    .int()
    .optional()
    .describe(
      "Base random seed. Each variant will use seed+variant_index for reproducibility"
    ),
  ...supportImageResponseParam,
};
export const imageVariantsGenerationSchema = z.object(imageVariantsGenerationShape);
export type ImageVariantsGenerationParams = z.infer<
  typeof imageVariantsGenerationSchema
>;

const imageVariantsGenerationOutputShape = {
  base_prompt: z.string().describe("Base prompt provided by the caller"),
  variation_mode: z
    .enum(["append", "replace", "seed"])
    .describe(
      "How variants were produced: 'seed' when varying only the random seed, or the value passed for prompt_variations"
    ),
  variants: z
    .array(
      z.object({
        variant_index: z.number().int().min(1),
        url: z.string().url(),
        prompt_used: z.string(),
        seed: z.number().int().optional(),
        saved_path: z.string().optional().describe("Absolute local path of the saved copy, when REPLICATE_OUTPUT_DIR is set"),
      })
    )
    .describe("Generated variants with the prompt and seed that produced each"),
  format: z.enum(["webp", "jpg", "png"]).describe("Output image format"),
  aspect_ratio: z.string().describe("Aspect ratio of the generated images"),
};
export const imageVariantsGenerationOutputSchema = z.object(imageVariantsGenerationOutputShape);

const runModelShape = {
  model_id: z
    .string()
    .min(1)
    .describe("Replicate model id to run (allowlist only)"),
  input: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      "Input payload for the selected model. A file input takes an https:// or data: URL, or file://<path> (the whole value, spaces as %20) for a local file inside REPLICATE_INPUT_DIR; when the server does not set REPLICATE_INPUT_DIR such a value is rejected instead of being sent as text."
    ),
};
export const runModelSchema = z.object(runModelShape);
export type RunModelParams = z.infer<typeof runModelSchema>;
