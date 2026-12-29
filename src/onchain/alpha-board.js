import { defaultAlphaCandidateLimit, emptyAlphaCandidates } from "./alpha-candidates.js";
import { activityFreshMs } from "./robinhood-activity.js";

export async function publishAlphaBoard(database, board, publishedAt = Date.now()) {
  return database.prepare(`
    INSERT INTO alpha_candidate_board (id, published_at, payload) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET published_at = excluded.published_at, payload = excluded.payload
    WHERE excluded.published_at >= alpha_candidate_board.published_at
      AND excluded.payload <> alpha_candidate_board.payload
  `).bind(publishedAt, JSON.stringify(board)).run();
}

export async function readAlphaBoard(database, limit = defaultAlphaCandidateLimit) {
  try {
    const row = await database.prepare(
      "SELECT published_at, payload FROM alpha_candidate_board WHERE id = 1"
    ).first();
    if (!row) return emptyAlphaCandidates("pending_collection", limit);

    const board = JSON.parse(row.payload);
    const now = Date.now();
    const oldest = now - board.lookbackMs;
    const recentPublications = board.recentPublications?.filter(item => item.publishedAt >= oldest);
    const observedAt = board.currentWindow?.observedAt ?? row.published_at;
    if ((board.status === "observed" || board.status === "partial") &&
        now - Math.min(observedAt, row.published_at) > activityFreshMs) {
      return { ...board, limit, status: "stale", reason: "activity_overdue",
        poolsReviewed: 0, eligibleCount: 0, candidates: [], recentPublications };
    }
    return { ...board, limit, recentPublications,
      candidates: board.candidates.filter(item => item.window.throughAt >= oldest).slice(0, limit) };
  } catch {
    return emptyAlphaCandidates("alpha_board_read_unavailable", limit);
  }
}
