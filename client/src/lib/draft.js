// An in-progress answer sheet, kept in this browser so that a reload, a dead
// battery or a stray back-swipe does not cost fifty questions of recall.
//
// It is keyed by student as well as by exam: a shared lab machine must not
// hand one student's recollections to whoever signs in next. Nothing is sent
// to the server — a draft is not a submission, and the one-submission-per-
// student rule only counts what was actually submitted.
//
// Every call is wrapped: in a private window, or with site data blocked,
// localStorage throws on access rather than returning null, and a page that
// cannot save a draft must still let you answer the paper.

const VERSION = 1;

export const draftKey = (userId, examId) => `papertruth.draft.v${VERSION}.${userId || 'anon'}.${examId}`;

export function readDraft(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const draft = JSON.parse(raw);
    if (!draft || draft.v !== VERSION) return null;
    const { answers, predictions, confidences, savedAt } = draft;
    if (!answers && !predictions && !confidences) return null;
    return {
      answers: answers || {},
      predictions: predictions || {},
      confidences: confidences || {},
      savedAt: Number(savedAt) || null
    };
  } catch {
    return null;
  }
}

export function writeDraft(key, { answers, predictions, confidences }) {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ v: VERSION, savedAt: Date.now(), answers, predictions, confidences })
    );
    return true;
  } catch {
    // Quota exceeded, or storage denied. The sheet still works; it just will
    // not survive a reload, and the banner says so rather than lying.
    return false;
  }
}

export function clearDraft(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing to undo */
  }
}

export function hasContent({ answers = {}, predictions = {}, confidences = {} }) {
  const used = (map) => Object.values(map).some((value) => value !== '' && value !== 0 && value != null);
  return used(answers) || used(predictions) || used(confidences);
}

export function savedAgo(savedAt) {
  if (!savedAt) return '';
  const seconds = Math.max(0, Math.round((Date.now() - savedAt) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
