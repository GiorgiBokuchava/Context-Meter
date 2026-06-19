const CONVERSATION_ID_PATTERN = /^c_[a-f0-9]+$/i;

export function isGeminiTurn(turn: unknown): turn is unknown[] {
  if (!Array.isArray(turn) || turn.length < 4) return false;

  const userArea = turn[2];
  const assistantArea = turn[3];
  if (!Array.isArray(userArea) || !Array.isArray(assistantArea)) return false;

  const prevIds = turn[0];
  const currentIds = turn[1];

  const hasConversationId =
    (Array.isArray(prevIds) &&
      typeof prevIds[0] === "string" &&
      CONVERSATION_ID_PATTERN.test(prevIds[0])) ||
    (Array.isArray(currentIds) &&
      typeof currentIds[0] === "string" &&
      CONVERSATION_ID_PATTERN.test(currentIds[0]));

  return hasConversationId;
}

function findDirectTurnList(node: unknown): unknown[][] | null {
  if (!Array.isArray(node)) return null;

  const turns = node.filter(isGeminiTurn);
  if (turns.length > 0 && turns.length === node.length) {
    return turns;
  }

  for (const child of node) {
    const found = findDirectTurnList(child);
    if (found && found.length > 0) return found;
  }

  return null;
}

export function extractTurnsFromPayload(data: unknown): unknown[][] | null {
  if (!Array.isArray(data)) return null;
  return findDirectTurnList(data);
}

export function getTurnTimestamp(turn: unknown[]): number {
  const timestamp = turn[4];
  if (!Array.isArray(timestamp) || timestamp.length === 0) return -1;

  const seconds = typeof timestamp[0] === "number" ? timestamp[0] : 0;
  const nanos = typeof timestamp[1] === "number" ? timestamp[1] : 0;
  return seconds * 1_000 + Math.floor(nanos / 1_000_000);
}

export function rankTurnsByRecency(turns: unknown[]): Array<{
  index: number;
  turn: unknown[];
  timestamp: number;
}> {
  return turns
    .map((turn, index) => {
      if (!Array.isArray(turn)) return null;
      return {
        index,
        turn,
        timestamp: getTurnTimestamp(turn),
      };
    })
    .filter((entry): entry is { index: number; turn: unknown[]; timestamp: number } =>
      Boolean(entry),
    )
    .sort((left, right) => {
      if (right.timestamp !== left.timestamp) {
        return right.timestamp - left.timestamp;
      }
      return left.index - right.index;
    });
}
