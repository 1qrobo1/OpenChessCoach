export const PUZZLE_REVIEWS_KEY = 'openchesscoach.puzzleReviews';
export const PUZZLE_REVIEW_LIMIT = 50;

export function addPuzzleReview(reviews, record) {
  if (!record?.id || !record?.puzzleKey || !record?.prevFen) return Array.isArray(reviews) ? reviews : [];
  const list = Array.isArray(reviews) ? reviews : [];
  return [record, ...list.filter((item) => item?.id !== record.id)].slice(0, PUZZLE_REVIEW_LIMIT);
}

export function readPuzzleReviews() {
  try {
    const saved = JSON.parse(localStorage.getItem(PUZZLE_REVIEWS_KEY) || '[]');
    return Array.isArray(saved)
      ? saved.filter((item) => item?.id && item?.puzzleKey && item?.prevFen && Array.isArray(item?.solutionLine))
      : [];
  } catch (_error) { return []; }
}

export function writePuzzleReviews(reviews) {
  try {
    localStorage.setItem(PUZZLE_REVIEWS_KEY, JSON.stringify(Array.isArray(reviews) ? reviews : []));
    return true;
  } catch (_error) { return false; }
}

export function removePuzzleReview(reviews, id) {
  return (Array.isArray(reviews) ? reviews : []).filter((item) => item?.id !== id);
}