# Replicate Flux MCP

[English](README.md) | **中文**

[![npm version](https://img.shields.io/npm/v/replicate-flux-mcp)](https://www.npmjs.com/package/replicate-flux-mcp)
[![CI](https://github.com/awkoy/replicate-flux-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/awkoy/replicate-flux-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-brightgreen)

**Replicate Flux MCP** 是一个 [Model Context Protocol](https://modelcontextprotocol.io)（MCP）服务器，让 AI 助手可以在 [Replicate](https://replicate.com) 上生成和编辑图片、生成 SVG，以及运行任意其他模型。它在本地通过 stdio 运行，使用你自己的 API token 调用 Replicate。

- 文生图：默认使用 [FLUX Schnell](https://replicate.com/black-forest-labs/flux-schnell)，也可以选用内置列表中的其他模型（FLUX.1、FLUX.2、FLUX.3、Kontext、Imagen 4、Ideogram v3 Turbo）。
- 批量生成、变体生成、基于指令的图片编辑，以及使用 [Recraft V3 SVG](https://replicate.com/recraft-ai/recraft-v3-svg) 生成 SVG。
- 可运行任意 Replicate 模型，并支持模型搜索和输入 schema 查询。
- 可选择把每个生成的文件另存到本地，因为 Replicate 的输出链接约一小时后失效。

![Demo](https://github.com/user-attachments/assets/ad6db606-ae3a-48db-a1cc-e1f88847769e)

## 目录

- [快速开始](#快速开始)
- [客户端配置](#客户端配置)
- [工具](#工具)
- [模型](#模型)
- [环境变量](#环境变量)
- [资源](#资源)
- [提示模板](#提示模板)
- [Docker](#docker)
- [开发](#开发)
- [故障排查](#故障排查)
- [示例](#示例)
- [许可证](#许可证)
- [链接](#链接)

## 快速开始

<!-- BEGIN pre-release notice: delete this whole block once a release newer than 0.4.0 is on npm -->
> [!WARNING]
> **npm 包落后于本文档。** `npx -y replicate-flux-mcp` 安装的是 npm 上的最新版本 0.4.0。在 0.4.0 中，`generate_image`、`generate_multiple_images`、`generate_image_variants` 和 `generate_svg` 调用真实的 Replicate API 时会失败，报错 `Output validation error … Expected string, received object at url`。0.4.0 也没有 `model_id` 参数和模型选择，没有 `run_model`、`edit_image`、`search_models`、`cancel_prediction`，没有 `--help` / `--version`，且只读取 `REPLICATE_API_TOKEN` 和 `REPLICATE_MODEL_ALLOWLIST`。修复以及下文的全部功能都在 `main` 分支上（[CHANGELOG](CHANGELOG.md) 中的 *Unreleased*）。在新版本发布之前，请用以下两种方式之一代替 `npx` 运行服务器，其余步骤不变。
>
> **从源码运行**（Node.js 22+）：
>
> ```bash
> git clone https://github.com/awkoy/replicate-flux-mcp.git
> cd replicate-flux-mcp
> npm ci
> npm run build
> ```
>
> ```json
> {
>   "mcpServers": {
>     "replicate-flux-mcp": {
>       "command": "node",
>       "args": ["/absolute/path/to/replicate-flux-mcp/build/index.js"],
>       "env": { "REPLICATE_API_TOKEN": "r8_your_token" }
>     }
>   }
> }
> ```
>
> **使用 Docker**（先在克隆的仓库中执行 `docker build -t replicate-flux-mcp .`）：
>
> ```json
> {
>   "mcpServers": {
>     "replicate-flux-mcp": {
>       "command": "docker",
>       "args": ["run", "--rm", "-i", "-e", "REPLICATE_API_TOKEN", "replicate-flux-mcp"],
>       "env": { "REPLICATE_API_TOKEN": "r8_your_token" }
>     }
>   }
> }
> ```
<!-- END pre-release notice -->

1. **安装 Node.js 22 或更高版本**（`node --version`）。
2. **获取 Replicate API token**：[replicate.com/account/api-tokens](https://replicate.com/account/api-tokens)。每次生成都会向该账户计费，因此账户需要有余额或绑定支付方式（[billing](https://replicate.com/account/billing)）。
3. **把服务器添加到 MCP 客户端。** 以 Claude Desktop 为例，打开 *Settings → Developer → Edit Config*（文件为 `claude_desktop_config.json`，macOS 位于 `~/Library/Application Support/Claude/`，Windows 位于 `%APPDATA%\Claude\`），加入：

   ```json
   {
     "mcpServers": {
       "replicate-flux-mcp": {
         "command": "npx",
         "args": ["-y", "replicate-flux-mcp"],
         "env": {
           "REPLICATE_API_TOKEN": "r8_your_token"
         }
       }
     }
   }
   ```

4. **重启客户端后直接提问**，例如：“生成一张日落时山间湖泊的图片”或“做一个纸飞机的 SVG 图标”。

其他客户端见下文，命令（`npx -y replicate-flux-mcp`）和环境变量都相同。

## 客户端配置

### Claude Code

```bash
claude mcp add replicate-flux-mcp --env REPLICATE_API_TOKEN=r8_your_token -- npx -y replicate-flux-mcp
```

### Cursor

项目内的 `.cursor/mcp.json`，或对所有项目生效的 `~/.cursor/mcp.json`：

```json
{
  "mcpServers": {
    "replicate-flux-mcp": {
      "command": "npx",
      "args": ["-y", "replicate-flux-mcp"],
      "env": {
        "REPLICATE_API_TOKEN": "r8_your_token"
      }
    }
  }
}
```

### VS Code

`.vscode/mcp.json`（VS Code 使用 `servers` 而不是 `mcpServers`）：

```json
{
  "servers": {
    "replicate-flux-mcp": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "replicate-flux-mcp"],
      "env": {
        "REPLICATE_API_TOKEN": "r8_your_token"
      }
    }
  }
}
```

### Codex

`~/.codex/config.toml`：

```toml
[mcp_servers.replicate]
command = "npx"
args = ["-y", "replicate-flux-mcp"]
env = { REPLICATE_API_TOKEN = "r8_your_token" }
# 生成往往超过 Codex 默认 60 秒的工具超时。
tool_timeout_sec = 300
```

### 可选设置

可以在 `env` 中 token 旁边加入任意[环境变量](#环境变量)。例如保存生成的文件并更换默认图片模型：

```json
{
  "mcpServers": {
    "replicate-flux-mcp": {
      "command": "npx",
      "args": ["-y", "replicate-flux-mcp"],
      "env": {
        "REPLICATE_API_TOKEN": "r8_your_token",
        "REPLICATE_OUTPUT_DIR": "~/Pictures/replicate",
        "REPLICATE_IMAGE_MODEL_ID": "black-forest-labs/flux-2-pro"
      }
    }
  }
}
```

### 从源码运行

```bash
git clone https://github.com/awkoy/replicate-flux-mcp.git
cd replicate-flux-mcp
npm ci
npm run build
```

然后在客户端配置中使用 `"command": "node"` 和 `"args": ["/absolute/path/to/replicate-flux-mcp/build/index.js"]`，`env` 部分保持不变。

### 目录站点

本服务器收录在 [Glama](https://glama.ai/mcp/servers/ss8n1knen8)。仓库中还有供 Smithery 部署使用的 `smithery.yaml`，它只传入 API token。

## 工具

| 工具 | 作用 | 结构化输出 | 保存文件¹ |
| --- | --- | :-: | :-: |
| `generate_image` | 使用默认或指定的图片模型进行文生图 | ✓ | ✓ |
| `generate_multiple_images` | 每个提示词生成一张图，1–10 个提示词并行 | ✓ | ✓ |
| `generate_image_variants` | 同一提示词的 2–10 个变体（按种子或按提示词修饰语） | ✓ | ✓ |
| `generate_svg` | 使用 Recraft V3 SVG 进行文生 SVG | ✓ | ✓ |
| `edit_image` | 用文字指令编辑已有图片 | ✓ | ✓ |
| `create_prediction` | 创建图片 prediction 并轮询约 50 秒 | — | — |
| `start_prediction` | 启动任意模型并立即返回 prediction id | ✓ | — |
| `get_prediction` | 查询单个 prediction 的状态和输出 | — | ✓ |
| `prediction_list` | 账户最近的 prediction | — | — |
| `cancel_prediction` | 取消正在运行的 prediction | ✓ | — |
| `search_models` | 按任务搜索 Replicate 公开模型 | ✓ | — |
| `get_model_schema` | 模型的输入 schema 和最新版本 | — | — |
| `run_replicate_model` | 以原始输入运行任意 Replicate 模型 | — | ✓ |
| `run_model` | 以原始输入运行服务器内置列表中的模型 | — | ✓ |

¹ 仅在设置了 [`REPLICATE_OUTPUT_DIR`](#保存生成的文件) 时。

通用行为：

- **内联图片**：图片类工具在返回 URL 的同时，以 MCP image content 返回图片本身。若客户端无法显示图片内容，请设置 `support_image_mcp_response_type: false`。
- **结构化输出**：标记 ✓ 的工具返回符合其 `outputSchema` 的 `structuredContent`，客户端无需解析文本即可读取 URL 和元数据。
- **错误**以 `isError: true` 的工具结果返回。Replicate 的 HTTP 错误（401/403、402、404、409、422、429、5xx）以及被拒绝的 `model_id` 会在末尾附带一行 `Fix:`，说明重试前需要改什么。
- **取消**：取消工具调用会中止正在进行的 Replicate 请求。`create_prediction`、`run_replicate_model` 和 `start_prediction` 会让创建 prediction 的请求先完成（以免丢失 id），然后在 Replicate 上取消该 prediction。
- **进度**：当客户端传入 `progressToken` 时，`generate_multiple_images` 和 `generate_image_variants` 会发送 `notifications/progress`。
- **注解**：`get_prediction`、`prediction_list`、`get_model_schema` 和 `search_models` 标记为只读；`cancel_prediction` 标记为破坏性操作；其余工具会创建计费的 prediction。

### 图片生成

#### `generate_image`

生成一张图片并等待完成。

```typescript
{
  prompt: string;                   // 必填
  model_id?: string;                // 内置列表中的图片模型；默认 REPLICATE_IMAGE_MODEL_ID 或 flux-schnell
  seed?: number;                    // 整数，用于复现结果
  go_fast?: boolean;                // 默认 true（fp8 量化）；false 使用 bf16
  megapixels?: "1" | "0.25";        // 默认 "1"
  num_outputs?: number;             // 1-4，默认 1；每张图都会返回并计费
  aspect_ratio?: string;            // "1:1"（默认）、"16:9"、"21:9"、"3:2"、"2:3"、"4:5"、"5:4"、"3:4"、"4:3"、"9:16"、"9:21"
  output_format?: "webp" | "jpg" | "png";  // 默认 "webp"
  output_quality?: number;          // 0-100，默认 80；png 忽略此项
  num_inference_steps?: number;     // 1-4，默认 4
  disable_safety_checker?: boolean; // 默认 false
  support_image_mcp_response_type?: boolean; // 默认 true：内联返回图片
}
```

结构化输出：`{ url, prompt, format, aspect_ratio, seed?, saved_path?, urls? }`。`num_outputs` 大于 1 时，`url` 和 `saved_path` 对应第一张图，`urls` 列出全部图片，每张图都有各自的 URL 行、内联图片和保存的文件。

**参数与其他模型**：这些参数就是 flux-schnell 自己的输入，会原样发送给它。对于其他模型，服务器会在每个进程内向 Replicate 获取一次该模型的输入 schema，只发送模型声明过的参数，并丢弃超出其枚举或取值范围的值（此时使用模型自己的默认值）。`prompt` 总是会发送。若无法获取 schema，则按原样发送输入。

#### `generate_multiple_images`

每个提示词生成一张图片，提示词并行执行。

```typescript
{
  prompts: string[];  // 必填，1-10 个提示词
  // 另有 model_id、seed、go_fast、megapixels、aspect_ratio、output_format、output_quality、
  // num_inference_steps、disable_safety_checker、support_image_mcp_response_type，含义同 generate_image
}
```

结构化输出：`{ images: [{ url, prompt, saved_path? }], format, aspect_ratio }`。

#### `generate_image_variants`

为同一提示词生成多个变体。

```typescript
{
  prompt: string;                         // 必填
  num_variants?: number;                  // 2-10，默认 4
  prompt_variations?: string[];           // 修饰语，每个变体一个，例如 ["in watercolor style", "as an oil painting"]
  variation_mode?: "append" | "replace";  // 默认 "append"："<prompt> <修饰语>"；"replace"：只用修饰语
  seed?: number;                          // 基础种子：variant_index 为 n 的变体使用 seed + n - 1
  // 另有 model_id、go_fast、megapixels、aspect_ratio、output_format、output_quality、
  // num_inference_steps、disable_safety_checker、support_image_mcp_response_type，含义同 generate_image
}
```

不传 `prompt_variations` 时，各变体只在种子上不同；传入时，变体数量取 `num_variants` 与修饰语数量中较小的一个。

结构化输出：`{ base_prompt, variation_mode, variants: [{ variant_index, url, prompt_used, seed?, saved_path? }], format, aspect_ratio }`；未提供修饰语时 `variation_mode` 为 `"seed"`。

#### `generate_svg`

使用 `recraft-ai/recraft-v3-svg` 生成 SVG，返回其 URL 和 SVG 标记。

```typescript
{
  prompt: string;  // 必填
  size?: string;   // 默认 "1024x1024"；另有 1365x1024、1024x1365、1536x1024、1024x1536、1820x1024、1024x1820、
                   // 1024x2048、2048x1024、1434x1024、1024x1434、1024x1280、1280x1024、1024x1707、1707x1024
  style?: "any" | "engraving" | "line_art" | "line_circuit" | "linocut";  // 默认 "any"
}
```

结构化输出：`{ url, prompt, size, style, svg?, saved_path? }`。

#### `edit_image`

用文字指令编辑已有图片，例如“把天空改成暴风雨”。不同编辑模型的图片输入字段名称不同（`input_image`、`image`、`input_images` 等），服务器会读取模型的输入 schema，把图片发送到它声明的字段。

```typescript
{
  prompt: string;                          // 必填：编辑指令
  image: string;                           // 必填：https:// URL（例如之前的生成结果）、data:image/...;base64 URL，或 file://<path>（见“本地输入文件”）
  model_id?: string;                       // 编辑模型；默认 REPLICATE_EDIT_MODEL_ID 或 flux-kontext-pro
  aspect_ratio?: string;                   // 例如 "match_input_image"、"1:1"、"16:9"；省略则用模型默认值
  output_format?: "webp" | "jpg" | "png";  // 省略则用模型默认值
  seed?: number;
  safety_tolerance?: number;               // 0（最严格）到 6；并非所有模型都接受完整范围
  support_image_mcp_response_type?: boolean; // 默认 true
}
```

模型未声明的选项会被跳过，并列在 `ignored_options` 中。模型 schema 不接受的值（超出枚举或范围）会被拒绝，并在 `Fix:` 行列出可接受的值。

结构化输出：`{ url, prompt, model, image_field, format?, aspect_ratio?, seed?, ignored_options?, saved_path? }`。

### Prediction

#### `create_prediction`

使用与 `generate_image` 相同的参数（不含 `support_image_mcp_response_type`）创建图片 prediction，每 2 秒轮询一次，共 25 次（约 50 秒），以 JSON 返回 prediction。若仍在运行，结果会给出其 id 并提示用 `get_prediction` 继续查询；失败或被取消的 prediction 作为错误返回。适用于模型速度慢于客户端工具超时的情况。

#### `start_prediction`

启动任意 Replicate 模型并立即返回 prediction id，不等待输出。适用于会超过客户端工具超时的任务（视频、音乐、大模型、冷启动），之后用该 id 调用 `get_prediction`，直到 prediction 完成。

```typescript
{
  model: string;                   // 必填："owner/name" 或 "owner/name:version"
  input: Record<string, unknown>;  // 必填：模型输入
}
```

模型引用、`REPLICATE_MODEL_ALLOWLIST` 和 `file://` 输入的规则与 [`run_replicate_model`](#run_replicate_model) 相同。

结构化输出：`{ id, status, model?, created_at? }`。

#### `get_prediction`

```typescript
{ predictionId: string }  // 必填
```

先以 JSON 返回 prediction，再给出文字摘要：状态、输出 URL（每行一个）或错误，以及耗时。设置了 `REPLICATE_OUTPUT_DIR` 时，成功的 prediction 的文件会在首次查询时保存；之后对同一 id 的调用返回相同的路径。保存失败时，下次调用会重试。

#### `prediction_list`

```typescript
{ limit?: number }  // 1-100，默认 50
```

返回账户最近的 prediction（从新到旧），并说明是否还有更多。

#### `cancel_prediction`

```typescript
{ predictionId: string }  // 必填
```

取消正在运行的 prediction。已经结束的 prediction 保持不变，并报告其最终状态。

结构化输出：`{ id, status, model? }`。

### 任意 Replicate 模型

#### `search_models`

通过 Replicate 的搜索 API（Replicate 标注为 beta）按用途搜索公开模型，例如“remove background”。

```typescript
{
  query: string;   // 必填
  limit?: number;  // 1-50，默认 20
}
```

结构化输出：`{ query, models: [{ model, description?, run_count?, tags?, url? }], collections: [{ slug, name?, description? }] }`。把 `model` 的值传给 `get_model_schema` 和 `run_replicate_model`。

#### `get_model_schema`

```typescript
{ model: string }  // 必填，"owner/name"
```

返回模型的描述、最新版本 id 和 OpenAPI 输入 schema。

#### `run_replicate_model`

按模型 schema 构造输入，运行 Replicate 上的任意模型。

```typescript
{
  model: string;                          // 必填："owner/name" 或 "owner/name:version"
  input: Record<string, unknown>;         // 必填：模型输入
  prefer_wait?: number;                   // 1-60，默认 60：Replicate 保持首个请求等待的秒数；不超过下述等待上限
  return_as?: "url" | "base64" | "both";  // 默认 "url"
}
```

**版本**：官方模型按名称运行。社区模型需要版本号，因此 `model` 未带版本时，服务器会查询该模型的最新版本并运行它，同时在结果中写明。查询结果按模型缓存十分钟。

**等待**：调用最多等待 `REPLICATE_MAX_WAIT_SECONDS` 秒（默认 50），从调用开始计时，包含版本查询和文件上传。默认值低于多数客户端 60 秒的工具超时；如果调高了客户端超时，也请调高此值（或设为 `0`），否则调用仍会在 50 秒后返回 id。若模型届时仍未完成，结果给出 prediction id 而不是输出，prediction 会继续运行（并计费）：请用 `get_prediction` 继续查询。预计耗时较长的任务请用 [`start_prediction`](#start_prediction)。

**本地文件**：设置了 `REPLICATE_INPUT_DIR` 时，值为 `file://<path>` 的输入会被上传到 Replicate，并替换为上传后文件的 URL。见[本地输入文件](#本地输入文件)。

文件输出按 `return_as` 返回：

- `"url"`：每个文件都以 URL 返回。
- `"both"`：每个文件都以 URL 返回；图片文件另外内联返回，SVG 文件另外以标记返回。
- `"base64"`：图片文件内联返回、SVG 文件以标记返回，不附 URL；其他文件（视频、音频等）返回一行文字，注明其类型和 URL。

内联图片仅限 PNG、JPEG、GIF 和 WebP。输出中任何位置的文件都会被找到，包括对象和嵌套列表内部。文本和 JSON 输出以文本返回；语言模型的输出（Replicate 以字符串片段列表返回）在模型 schema 如此标注时会拼接为一段文本。

如需限制可运行的模型，请设置 `REPLICATE_MODEL_ALLOWLIST`（见[环境变量](#环境变量)）。设置了白名单时，显式给出的版本会先向 Replicate 核对，不属于该模型则拒绝。

#### `run_model`

以原样发送的原始输入，运行服务器内置列表中的模型（[模型](#模型)一节中的图片、SVG、视频和图片修复模型）。

```typescript
{
  model_id: string;                 // 必填，来自内置列表
  input?: Record<string, unknown>;  // 模型输入
}
```

`run_model` 不检查 `REPLICATE_MODEL_ALLOWLIST`，也没有等待上限；`file://` 输入的规则与 `run_replicate_model` 相同。其他模型请用 `run_replicate_model`。

## 模型

| 用途 | 模型 | 默认 |
| --- | --- | --- |
| 图片生成（`generate_image`、`generate_multiple_images`、`generate_image_variants`、`create_prediction`） | `black-forest-labs/flux-schnell`、`black-forest-labs/flux-dev`、`black-forest-labs/flux-1.1-pro`、`black-forest-labs/flux-1.1-pro-ultra`、`black-forest-labs/flux-krea-dev`、`black-forest-labs/flux-kontext-pro`、`black-forest-labs/flux-kontext-max`、`black-forest-labs/flux-2-dev`、`black-forest-labs/flux-2-pro`、`black-forest-labs/flux-2-flex`、`black-forest-labs/flux-2-max`、`black-forest-labs/flux-2-klein-4b`、`black-forest-labs/flux-2-klein-9b`、`black-forest-labs/flux-3-image`、`black-forest-labs/flux-3.1-image`、`google/imagen-4`、`ideogram-ai/ideogram-v3-turbo` | `black-forest-labs/flux-schnell` |
| 图片编辑（`edit_image`） | `black-forest-labs/flux-kontext-pro`、`black-forest-labs/flux-kontext-max`、`black-forest-labs/flux-2-pro`、`black-forest-labs/flux-2-flex`，以及 `REPLICATE_EDIT_MODEL_ID` 指定的模型 | `black-forest-labs/flux-kontext-pro` |
| SVG（`generate_svg`） | `recraft-ai/recraft-v3-svg` | `recraft-ai/recraft-v3-svg` |
| 仅 `run_model`，在上述之外 | `minimax/video-01`、`luma/reframe-video`、`topazlabs/video-upscale`、`topazlabs/image-upscale`、`szcho/codeformer`、`tencentarc/gfpgan` | — |
| `run_replicate_model`、`start_prediction` | Replicate 上的任意模型，可用 `REPLICATE_MODEL_ALLOWLIST` 限制 | — |

不在列表中的模型会被这些工具拒绝，并给出允许的 id 列表。自动化测试使用的是模拟的 Replicate 客户端，因此各模型与通用图片参数的配合情况尚未在真实 API 上验证；flux-schnell 以外的模型只会收到其 schema 声明过的参数（见 [`generate_image`](#generate_image)）。

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `REPLICATE_API_TOKEN` | 是 | Replicate [API token](https://replicate.com/account/api-tokens)。缺少时服务器启动即退出。 |
| `REPLICATE_IMAGE_MODEL_ID` | 否 | 图片生成工具的默认模型，必须在内置图片列表中；否则这些工具在未传 `model_id` 时会报错。空值或空白视为未设置。默认 `black-forest-labs/flux-schnell`。 |
| `REPLICATE_SVG_MODEL_ID` | 否 | `generate_svg` 的默认模型，必须在内置 SVG 列表中，目前该列表只有 `recraft-ai/recraft-v3-svg`。空值或空白视为未设置。 |
| `REPLICATE_EDIT_MODEL_ID` | 否 | `edit_image` 的默认模型。接受任意 `owner/name`，并与内置编辑模型一起被允许。默认 `black-forest-labs/flux-kontext-pro`。 |
| `REPLICATE_MODEL_ALLOWLIST` | 否 | 逗号分隔的 `owner/name` 列表，限制 `run_replicate_model` 和 `start_prediction` 可运行的模型，匹配时忽略 `:version` 部分。不设置：允许任意模型；设置为空：全部拒绝。仅在启动时读取一次。 |
| `REPLICATE_OUTPUT_DIR` | 否 | 另存生成文件的目录。不设置或为空：关闭。见下文。 |
| `REPLICATE_INPUT_DIR` | 否 | 允许模型输入以 `file://<path>` 发送本地文件的目录，必须是绝对路径或以 `~/` 开头。不设置：关闭。见[本地输入文件](#本地输入文件)。 |
| `REPLICATE_INPUT_MAX_MB` | 否 | 每个本地输入文件的大小上限（MB）。默认 25，最大 100。 |
| `REPLICATE_MAX_WAIT_SECONDS` | 否 | `run_replicate_model` 等待输出的最长时间，超过后返回 prediction id 供 `get_prediction` 查询。默认 50；`0` 表示不限时。 |

`replicate-flux-mcp --help`（或 `-h`）会列出同样的变量，`--version`（或 `-v`）打印版本号，两者都不需要 token。只读取第一个参数：若它不是这四者之一，服务器会打印用法并以退出码 2 退出，不会启动。

### 保存生成的文件

Replicate 会在 prediction 完成约一小时后删除输出文件。设置 `REPLICATE_OUTPUT_DIR` 后，`generate_image`、`generate_multiple_images`、`generate_image_variants`、`generate_svg`、`edit_image`、`run_replicate_model` 和 `run_model` 会把每个输出文件另存到该目录，`get_prediction` 会在首次查询时保存成功的 prediction 的文件（`create_prediction` 和 `start_prediction` 不保存）。

- 开头的 `~` 表示用户主目录；相对路径相对于服务器的工作目录解析，建议使用绝对路径。目录不存在时会自动创建。
- 文件名为 `<timestamp>-<tool>-<random>.<ext>`，不会覆盖已有文件；提示词和输出 URL 中的内容都不会进入路径。
- 只下载托管在 `replicate.delivery` 上的文件（或内联的 `data:` URI）。
- 结果中会显示 `Saved to: <path>`，有结构化输出的工具还会带上 `saved_path`。保存失败只会附加一条说明，不会让调用失败，因为生成已经计费。

### 本地输入文件

默认关闭。设置 `REPLICATE_INPUT_DIR` 后，`run_replicate_model`、`start_prediction`、`run_model` 和 `edit_image` 接受 `file://<path>` 作为输入值。服务器通过 Replicate 的 Files API 上传该文件，并把上传后文件的 URL 发送给模型。Replicate 保留上传文件约 24 小时。

- `REPLICATE_INPUT_DIR` 必须是绝对路径或以 `~/` 开头。`/`、用户主目录及其上级目录会被拒绝，因为此设置允许工具调用把该目录内的任何文件发送到 Replicate。
- 标记必须是完整的值：`"image": "file:///data/in/photo.png"`。空格写作 `%20`。仅仅包含 `file://` 的值会作为文本发送。
- 只读取目录内的普通文件。离开该目录的路径、指向目录外的符号链接以及有多个硬链接的文件都会被拒绝。
- 超过 `REPLICATE_INPUT_MAX_MB` 的文件会被拒绝。一次调用最多发送 16 个文件。
- 如果在部分文件已上传后，上传或 prediction 请求失败，这些文件会留在你的 Replicate 账户中，直到 Replicate 将其删除。
- 未设置 `REPLICATE_INPUT_DIR` 时，`file://<path>` 值会被拒绝并返回错误，而不是作为文本发送给模型。

## 资源

用于浏览账户 prediction 历史的资源模板：

| URI | 列出 | 读取单项返回 |
| --- | --- | --- |
| `images://{id}` | 内置图片模型（以及 `REPLICATE_IMAGE_MODEL_ID`）中成功且输出仍存在的 prediction | 图片 |
| `svglist://{id}` | SVG 模型成功的 prediction | SVG 标记 |
| `predictions://{id}` | 账户的全部 prediction | prediction 的 JSON |

列出资源时会遍历账户的全部 prediction 历史，账户记录多时可能较慢。Replicate 删除输出后，读取该项会返回一条文字说明。

## 提示模板

供支持 MCP prompts 的客户端使用。每个模板会让模型以合适的设置调用 `generate_image` 或 `generate_svg`。

| 模板 | 生成内容 | 参数 |
| --- | --- | --- |
| `logo` | 品牌或产品 logo（1:1，png） | `brand`、`style?`、`palette?` |
| `portrait` | 写实人像（3:4，jpg） | `subject`、`mood?`、`lens?` |
| `svg-icon` | 单一概念的矢量图标 | `concept`、`style?` |
| `product-shot` | 棚拍产品照（1:1，jpg） | `product`、`surface?` |
| `isometric-diagram` | 等轴测技术插图（16:9，png） | `subject`、`emphasis?` |

## Docker

目前没有发布现成镜像，请从仓库构建：

```bash
docker build -t replicate-flux-mcp .
docker run --rm -i -e REPLICATE_API_TOKEN=r8_your_token replicate-flux-mcp
# 或：REPLICATE_API_TOKEN=r8_your_token docker compose run --rm replicate-flux-mcp
```

在 MCP 客户端中使用镜像时，用 `-i` 运行并传入 token：

```json
{
  "mcpServers": {
    "replicate-flux-mcp": {
      "command": "docker",
      "args": ["run", "--rm", "-i", "-e", "REPLICATE_API_TOKEN", "replicate-flux-mcp"],
      "env": { "REPLICATE_API_TOKEN": "r8_your_token" }
    }
  }
}
```

镜像基于固定 digest 的 `node:24-alpine`，只包含生产依赖，并以非 root 的 `node` 用户运行。`REPLICATE_OUTPUT_DIR` 是容器内的路径，请挂载一个该用户可写的目录，例如 `-e REPLICATE_OUTPUT_DIR=/data/outputs -v "$PWD/outputs:/data/outputs"`。

## 开发

```bash
npm ci             # 按 package-lock.json 精确安装
npm run build      # 编译到 build/
npm run watch      # 修改后自动重新编译
npm test           # Vitest 测试（需先构建）
```

使用 [MCP Inspector](https://github.com/modelcontextprotocol/inspector) 和自己的 token 手动试用：

```bash
npx @modelcontextprotocol/inspector -e REPLICATE_API_TOKEN=r8_your_token node build/index.js
```

（`npm run inspector` 做的是同一件事，但使用占位 token，在脚本或 Inspector 界面中填入真实 token 之前，工具调用都会失败。）

测试全部使用模拟的 Replicate 客户端，不会调用 Replicate：包括与 SDK v2 迁移前记录的接口基线对比的检查（`tests/fixtures/tool-inputs.v0.4.1.json`，以当时 `package.json` 中的版本命名；0.4.1 从未发布到 npm）、以 2025 年代客户端和 2026-07-28 客户端身份进行的 stdio 测试、新工具、基于 schema 的输入过滤、`REPLICATE_OUTPUT_DIR`、`create_prediction` 轮询、`--version` / `--help`（包括检查 `--help` 是否列出英文 README 中的每个环境变量）以及 `Fix:` 提示。GitHub Actions 在 Node 22 和 24 上运行 `npm ci --ignore-scripts`、`npm audit --omit=dev`、构建和测试，并构建 Docker 镜像做 `--version` 冒烟测试。

技术栈：[MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) v2（`@modelcontextprotocol/server`）、[`replicate`](https://www.npmjs.com/package/replicate) 客户端、zod 4 和 TypeScript。服务器通过 stdio 同时支持 2025 年代的客户端（`initialize`）和 2026-07-28 协议修订版的客户端，不声明 `logging` capability，诊断信息输出到 stderr。从 SDK v1 版本升级的说明见 [UPGRADE.md](UPGRADE.md)。

## 故障排查

原因已知时，工具错误末尾会有一行 `Fix:`，既给模型看，也给你看。服务器自身的消息输出到 stderr，大多数客户端会显示在 MCP 日志中。

- **服务器无法启动**：客户端 `env` 中缺少 `REPLICATE_API_TOKEN`（日志会提示），或客户端使用的 Node.js 低于 22。图形界面客户端使用的 Node 可能与终端中的不同。
<!-- pre-release notice: delete this item together with the block under 快速开始 -->
- **出现 `Output validation error … Expected string, received object at url`，或缺少本文档中的某个工具或选项**：`npx` 运行的是 npm 上的 0.4.0 版本，见[快速开始](#快速开始)下的说明。
- **401 或 403**：token 错误或已撤销。新建一个并重启客户端。
- **402 Payment Required**：Replicate 账户没有余额或支付方式，请在 [replicate.com/account/billing](https://replicate.com/account/billing) 添加。
- **`model_id ... is not allowed`**：该模型不在对应工具的[内置列表](#模型)中。其他模型请用 `run_replicate_model`。
- **422**：模型拒绝了输入，请用 `get_model_schema` 检查。
- **429**：触发速率限制。稍等再试，并尽量用一次 `generate_multiple_images` 代替多次并行的 `generate_image`。
- **慢模型导致客户端超时**：生成类工具会等待 prediction 完成，有些客户端会先放弃（Codex 默认 60 秒）。可以调高客户端的工具超时，或先用 `create_prediction` 再用 `get_prediction`；不再需要的 prediction 可用 `cancel_prediction` 停止。超时的调用可能已经创建了计费的 prediction，重试前请先查看 `prediction_list`。
- **图片链接失效**：Replicate 输出链接约一小时后过期。设置 `REPLICATE_OUTPUT_DIR` 保存副本。
- **聊天中不显示图片**：如果客户端无法渲染图片内容，传入 `support_image_mcp_response_type: false` 只获取 URL。
- **被安全过滤器拦截**：换一种方式描述提示词。

## 示例

| 多个提示词 | 提示词变体 |
|-----------------|-----------------|
| ![多提示词示例："A serene mountain lake at sunset"、"A bustling city street at night"、"A peaceful garden in spring"](https://github.com/user-attachments/assets/e5ac56d2-bfbb-4f33-938c-a3d7bffeee60) | ![变体示例：基础提示词 "A majestic castle"，修饰语 "in watercolor style"、"as an oil painting"、"with gothic architecture"](https://github.com/user-attachments/assets/8ebe5992-4803-4bf3-a82a-251135b0698a) |

`generate_multiple_images`，一次生成三张不同的图片：

```json
{
  "prompts": [
    "A red sports car on a mountain road",
    "A blue sports car on a beach",
    "A vintage sports car in a city street"
  ]
}
```

`generate_image_variants`，同一提示词的四个种子（42–45）：

```json
{
  "prompt": "A futuristic city skyline at night",
  "num_variants": 4,
  "seed": 42
}
```

`generate_image_variants`，每个风格修饰语一个变体：

```json
{
  "prompt": "A character portrait",
  "prompt_variations": ["in anime style", "in watercolor style", "in oil painting style", "as a 3D render"]
}
```

`edit_image`，编辑之前的生成结果：

```json
{
  "prompt": "Make it a snowy winter night",
  "image": "https://replicate.delivery/.../output.webp"
}
```

## 许可证

MIT，见 [LICENSE](LICENSE)。欢迎贡献：fork 仓库、新建分支、运行 `npm run build && npm test` 后提交 pull request；问题和功能建议请提交 [GitHub issue](https://github.com/awkoy/replicate-flux-mcp/issues)。作者：[Yaroslav Boiko](https://yaroslavboiko.com)。

## 链接

- [Model Context Protocol](https://modelcontextprotocol.io)
- [Replicate 文档](https://replicate.com/docs)
- [Replicate：免费试用模型](https://replicate.com/collections/try-for-free)
- [Changelog](CHANGELOG.md) · [升级说明（UPGRADE.md）](UPGRADE.md)
