import {
  type EngineSource,
  type RawConversation,
  type SourceReport,
  type SourceState,
  canonicalSignalExternalId,
  mergeSourceResults,
} from "./opportunityEngine";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type CollectedSource = {
  state: SourceState;
  message: string;
  items: RawConversation[];
};

function sourceMessage(source: EngineSource, state: SourceState, detail?: string): string {
  if (state === "unavailable") return detail || `${source} could not be reached.`;
  if (state === "empty") return "Search succeeded. No matching conversations.";
  if (state === "unknown") return "Not fetched yet.";
  return "Fetched.";
}

async function readJson(response: Response): Promise<any> {
  return response.json().catch(() => null);
}

const BLUESKY_SEARCH_BASES = [
  "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts",
  "https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts",
];

export async function collectBluesky(input: {
  query: string;
  fetchImpl?: FetchLike;
  fixture?: boolean;
}): Promise<CollectedSource> {
  const fetchImpl = input.fetchImpl || fetch;
  const failures: string[] = [];
  let posts: any[] = [];
  try {
    for (const base of BLUESKY_SEARCH_BASES) {
      const url = new URL(base);
      url.searchParams.set("q", input.query);
      url.searchParams.set("limit", "15");
      url.searchParams.set("sort", "latest");
      const response = await fetchImpl(url.toString(), {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        failures.push(`${response.status}`);
        continue;
      }
      const json = await readJson(response);
      posts = Array.isArray(json?.posts) ? json.posts : [];
      failures.length = 0;
      break;
    }
    if (failures.length === BLUESKY_SEARCH_BASES.length) {
      return {
        state: "unavailable",
        message: sourceMessage("bluesky", "unavailable", `Bluesky returned ${failures.join(", ")}.`),
        items: [],
      };
    }
    const items: RawConversation[] = posts
      .map((post: any): RawConversation | null => {
        const quote = String(post?.record?.text || "").trim();
        const uri = String(post?.uri || "");
        const handle = String(post?.author?.handle || "");
        const rkey = uri.split("/").pop() || "";
        if (!quote || !uri) return null;
        return {
          id: uri,
          source: "bluesky",
          sourceType: "bluesky_search_post",
          externalId: canonicalSignalExternalId({ source: "bluesky", uri }),
          quote,
          url: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : null,
          publishedAt: post?.record?.createdAt || post?.indexedAt || null,
          authorId: post?.author?.did || null,
          authorName: handle || post?.author?.displayName || null,
          fixture: input.fixture === true,
        };
      })
      .filter(Boolean) as RawConversation[];
    return {
      state: items.length ? "ok" : "empty",
      message: sourceMessage("bluesky", items.length ? "ok" : "empty"),
      items,
    };
  } catch (error) {
    return {
      state: "unavailable",
      message: sourceMessage(
        "bluesky",
        "unavailable",
        error instanceof Error ? error.message : "Bluesky could not be reached."
      ),
      items: [],
    };
  }
}

export async function collectYouTube(input: {
  query: string;
  apiKey: string | null;
  fetchImpl?: FetchLike;
  fixture?: boolean;
}): Promise<CollectedSource> {
  if (!input.apiKey) {
    return {
      state: "unavailable",
      message: "YouTube search is unavailable because YOUTUBE_API_KEY is not set.",
      items: [],
    };
  }
  const fetchImpl = input.fetchImpl || fetch;
  try {
    const search = new URL("https://www.googleapis.com/youtube/v3/search");
    search.searchParams.set("part", "snippet");
    search.searchParams.set("type", "video");
    search.searchParams.set("q", input.query);
    search.searchParams.set("maxResults", "3");
    search.searchParams.set("order", "date");
    search.searchParams.set("key", input.apiKey);
    const searchResponse = await fetchImpl(search.toString(), { cache: "no-store" });
    if (!searchResponse.ok) {
      return {
        state: "unavailable",
        message: sourceMessage("youtube", "unavailable", `YouTube search returned ${searchResponse.status}.`),
        items: [],
      };
    }
    const searchJson = await readJson(searchResponse);
    const videoId = searchJson?.items?.find((item: any) => item?.id?.videoId)?.id?.videoId;
    if (!videoId) {
      return { state: "empty", message: sourceMessage("youtube", "empty"), items: [] };
    }
    const comments = new URL("https://www.googleapis.com/youtube/v3/commentThreads");
    comments.searchParams.set("part", "snippet");
    comments.searchParams.set("videoId", videoId);
    comments.searchParams.set("maxResults", "20");
    comments.searchParams.set("order", "time");
    comments.searchParams.set("textFormat", "plainText");
    comments.searchParams.set("key", input.apiKey);
    const commentResponse = await fetchImpl(comments.toString(), { cache: "no-store" });
    if (!commentResponse.ok) {
      return {
        state: "unavailable",
        message: sourceMessage("youtube", "unavailable", `YouTube comments returned ${commentResponse.status}.`),
        items: [],
      };
    }
    const commentJson = await readJson(commentResponse);
    const threads = Array.isArray(commentJson?.items) ? commentJson.items : [];
    const items: RawConversation[] = threads
      .map((thread: any): RawConversation | null => {
        const snippet = thread?.snippet?.topLevelComment?.snippet;
        const quote = String(snippet?.textDisplay || snippet?.textOriginal || "").trim();
        const commentId = String(thread?.snippet?.topLevelComment?.id || thread?.id || "");
        if (!quote || !commentId) return null;
        return {
          id: commentId,
          source: "youtube",
          sourceType: "youtube_public_comment",
          externalId: canonicalSignalExternalId({
            source: "youtube",
            videoId,
            commentId,
          }),
          quote,
          url: `https://www.youtube.com/watch?v=${videoId}&lc=${commentId}`,
          publishedAt: snippet?.publishedAt || null,
          authorId: snippet?.authorChannelId?.value || null,
          authorName: snippet?.authorDisplayName || null,
          fixture: input.fixture === true,
        };
      })
      .filter(Boolean) as RawConversation[];
    return {
      state: items.length ? "ok" : "empty",
      message: sourceMessage("youtube", items.length ? "ok" : "empty"),
      items,
    };
  } catch (error) {
    return {
      state: "unavailable",
      message: sourceMessage(
        "youtube",
        "unavailable",
        error instanceof Error ? error.message : "YouTube could not be reached."
      ),
      items: [],
    };
  }
}

export async function collectForOffers(input: {
  queries: string[];
  apiKey: string | null;
  fetchImpl?: FetchLike;
  now?: Date;
}): Promise<{ reports: SourceReport[]; items: RawConversation[] }> {
  const fetchedAt = (input.now || new Date()).toISOString();
  if (!input.queries.length) {
    return mergeSourceResults({
      youtube: {
        state: "empty",
        message: "Save an offer to match conversations.",
        items: [],
      },
      bluesky: {
        state: "empty",
        message: "Save an offer to match conversations.",
        items: [],
      },
      fetchedAt,
    });
  }
  const query = input.queries[0];
  const [youtube, bluesky] = await Promise.all([
    collectYouTube({ query, apiKey: input.apiKey, fetchImpl: input.fetchImpl }),
    collectBluesky({ query, fetchImpl: input.fetchImpl }),
  ]);
  return mergeSourceResults({ youtube, bluesky, fetchedAt });
}

export async function collectOwnYouTubeComments(input: {
  accessToken: string | null;
  fetchImpl?: FetchLike;
}): Promise<CollectedSource> {
  if (!input.accessToken) {
    return {
      state: "unavailable",
      message: "YouTube comments on your channel need a connected YouTube account.",
      items: [],
    };
  }
  const fetchImpl = input.fetchImpl || fetch;
  const headers = { authorization: `Bearer ${input.accessToken}` };
  try {
    const channelResponse = await fetchImpl(
      "https://www.googleapis.com/youtube/v3/channels?part=id&mine=true",
      { headers, cache: "no-store" }
    );
    if (!channelResponse.ok) {
      return {
        state: "unavailable",
        message: `Your YouTube channel could not be read (${channelResponse.status}).`,
        items: [],
      };
    }
    const channelJson = await readJson(channelResponse);
    const channelId = channelJson?.items?.[0]?.id;
    if (!channelId) {
      return { state: "empty", message: "Search succeeded. No comments on your channel.", items: [] };
    }
    const searchResponse = await fetchImpl(
      "https://www.googleapis.com/youtube/v3/search?part=snippet&forMine=true&type=video&maxResults=5&order=date",
      { headers, cache: "no-store" }
    );
    if (!searchResponse.ok) {
      return {
        state: "unavailable",
        message: `Your YouTube videos could not be read (${searchResponse.status}).`,
        items: [],
      };
    }
    const searchJson = await readJson(searchResponse);
    const videoIds = (searchJson?.items || [])
      .map((item: any) => item?.id?.videoId)
      .filter(Boolean)
      .slice(0, 3);
    const items: RawConversation[] = [];
    for (const videoId of videoIds) {
      const comments = new URL("https://www.googleapis.com/youtube/v3/commentThreads");
      comments.searchParams.set("part", "snippet");
      comments.searchParams.set("videoId", videoId);
      comments.searchParams.set("maxResults", "10");
      const commentResponse = await fetchImpl(comments.toString(), { headers, cache: "no-store" });
      if (!commentResponse.ok) continue;
      const commentJson = await readJson(commentResponse);
      for (const thread of commentJson?.items || []) {
        const snippet = thread?.snippet?.topLevelComment?.snippet;
        const authorChannel = snippet?.authorChannelId?.value || "";
        if (!snippet || authorChannel === channelId) continue;
        const commentId = String(thread?.snippet?.topLevelComment?.id || "");
        const quote = String(snippet.textDisplay || snippet.textOriginal || "").trim();
        if (!commentId || !quote) continue;
        items.push({
          id: commentId,
          source: "youtube",
          sourceType: "youtube_own_comment",
          externalId: canonicalSignalExternalId({
            source: "youtube",
            videoId,
            commentId,
          }),
          quote,
          url: `https://www.youtube.com/watch?v=${videoId}&lc=${commentId}`,
          publishedAt: snippet.publishedAt || null,
          authorId: authorChannel || null,
          authorName: snippet.authorDisplayName || null,
        });
      }
    }
    return {
      state: items.length ? "ok" : "empty",
      message: items.length
        ? "Fetched."
        : "Search succeeded. No comments from other people on your channel.",
      items,
    };
  } catch (error) {
    return {
      state: "unavailable",
      message: error instanceof Error ? error.message : "Your YouTube channel could not be read.",
      items: [],
    };
  }
}
