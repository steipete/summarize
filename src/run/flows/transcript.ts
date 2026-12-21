import type { ExtractedLinkContent } from "../../content/index.js";
import { createCliTranslator, resolveCliLocaleFromEnv } from "../../locale.js";
import {
  identifySpeakersInExtractedContent,
  rememberSpeakerMappings,
  SpeakerIdentificationError,
} from "../../speaker-identification/index.js";
import { readTweetWithPreferredClient } from "../bird.js";
import { resolveTwitterCookies } from "../cookies/twitter.js";
import { hasBirdCli, hasXurlCli } from "../env.js";
import { writeVerbose } from "../logging.js";
import type { AssetSummaryContext } from "./asset/types.js";

export function tweetClientOptions(env: AssetSummaryContext["env"]) {
  return {
    readTweetWithBird:
      hasXurlCli(env) || hasBirdCli(env)
        ? ({ url, timeoutMs }: { url: string; timeoutMs: number }) =>
            readTweetWithPreferredClient({ url, timeoutMs, env })
        : null,
    resolveTwitterCookies: async () => {
      const { cookies, warnings } = await resolveTwitterCookies({ env });
      return { cookiesFromBrowser: cookies.cookiesFromBrowser, source: cookies.source, warnings };
    },
  };
}

export async function identifyTranscriptSpeakers({
  extracted,
  sourceUrl,
  openaiApiKey,
  maxContentCharacters,
  fetchImpl,
  io,
  flags,
  model,
  record,
}: {
  extracted: ExtractedLinkContent;
  sourceUrl: string;
  openaiApiKey: string | null;
  maxContentCharacters: number | null;
  fetchImpl: typeof fetch;
  io: Pick<AssetSummaryContext, "stderr" | "envForRun">;
  flags: Pick<
    AssetSummaryContext,
    "speakerIdentification" | "configPath" | "timeoutMs" | "verbose" | "verboseColor"
  >;
  model: Pick<AssetSummaryContext, "apiStatus" | "llmCalls">;
  record: "attempts" | "usage";
}) {
  const { speakerIdentification: settings, configPath } = flags;
  if (!settings) return { extracted, cacheable: true };
  const identified = await identifySpeakersInExtractedContent({
    extracted,
    sourceUrl,
    settings,
    openaiApiKey,
    openaiBaseUrl: model.apiStatus.providerBaseUrls.openai,
    timeoutMs: flags.timeoutMs,
    maxContentCharacters,
    fetchImpl,
  });
  if (record === "attempts" ? identified.inferenceAttempted : identified.usage) {
    model.llmCalls.push({
      provider: "openai",
      model: settings.model,
      usage: identified.usage,
      purpose: "speaker-identification",
    });
  }
  if (identified.warning) {
    writeVerbose(io.stderr, flags.verbose, identified.warning, flags.verboseColor, io.envForRun);
    const t = createCliTranslator(resolveCliLocaleFromEnv(io.envForRun));
    io.stderr.write(`${t("warning.detail", { message: identified.warning })}\n`);
  }
  if (settings.remember) {
    if (!configPath || !identified.transcriptHash) {
      throw new SpeakerIdentificationError(
        "Unable to resolve the config path or transcript hash for --remember-speakers.",
      );
    }
    try {
      await rememberSpeakerMappings({
        configPath,
        settings,
        mappings: identified.mappings,
        transcriptHash: identified.transcriptHash,
      });
    } catch (error) {
      throw new SpeakerIdentificationError(
        `Failed to remember speaker mappings: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { extracted: identified.extracted, cacheable: identified.cacheable };
}
