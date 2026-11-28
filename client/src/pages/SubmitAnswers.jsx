import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { api } from '../api/client.js';
import { useAsync } from '../api/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { clearDraft, draftKey, hasContent, readDraft, savedAgo, writeDraft } from '../lib/draft.js';
import { Badge, ErrorNote, Page, Ring, Spinner, StatusBadge } from '../components/ui.jsx';
import { staggerContainer, staggerItem } from '../components/motion.js';
import ExamTabs from '../components/ExamTabs.jsx';


const CONFIDENCE_LABELS = {
  0: 'not set',
  1: '1 — guessing',
  2: '2 — unsure',
  3: '3 — fairly sure',
  4: '4 — confident',
  5: '5 — certain'
};

export default function SubmitAnswers() {
  const { examId } = useParams();
  const navigate = useNavigate();
  const { data, error, loading } = useAsync(() => api.exam(examId), [examId]);

  const { user } = useAuth();
  const storeKey = draftKey(user?.id, examId);

  // Read the draft during the first render rather than in an effect. An effect
  // would run after the save effect below had already seen empty state, and
  // would have written that emptiness over the thing it was meant to restore.
  const [restored] = useState(() => readDraft(storeKey));
  const [answers, setAnswers] = useState(() => restored?.answers || {});
  const [predictions, setPredictions] = useState(() => restored?.predictions || {});
  const [confidences, setConfidences] = useState(() => restored?.confidences || {});
  const [restoredAt] = useState(() => restored?.savedAt || null);
  const [showDraftNotice, setShowDraftNotice] = useState(() => Boolean(restored));
  const [draftSaved, setDraftSaved] = useState(() => Boolean(restored));
  const [storageBlocked, setStorageBlocked] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showPredictions, setShowPredictions] = useState(true);

  const keyRef = useRef(storeKey);
  const lastSaved = useRef(
    JSON.stringify([restored?.answers || {}, restored?.predictions || {}, restored?.confidences || {}])
  );

  const exam = data?.exam;
  const questions = data?.questions || [];
  const answeredCount = Object.values(answers).filter(Boolean).length;
  const predictedCount = Object.values(predictions).filter(Boolean).length;

  const progress = useMemo(
    () => (questions.length ? Math.round((answeredCount / questions.length) * 100) : 0),
    [answeredCount, questions.length]
  );

  // Moving between two exams' sheets without unmounting: the first render's
  // lazy initialisers have already run, so this is the only place left to
  // swap drafts.
  useEffect(() => {
    if (keyRef.current === storeKey) return;
    keyRef.current = storeKey;
    const draft = readDraft(storeKey);
    lastSaved.current = JSON.stringify([
      draft?.answers || {},
      draft?.predictions || {},
      draft?.confidences || {}
    ]);
    setAnswers(draft?.answers || {});
    setPredictions(draft?.predictions || {});
    setConfidences(draft?.confidences || {});
    setShowDraftNotice(Boolean(draft));
    setDraftSaved(Boolean(draft));
  }, [storeKey]);

  // Save on a short delay: a short-answer field would otherwise write on every
  // keystroke, and the whole sheet is serialised each time.
  useEffect(() => {
    if (keyRef.current !== storeKey) return undefined;
    const snapshot = JSON.stringify([answers, predictions, confidences]);
    if (snapshot === lastSaved.current) return undefined;
    const timer = setTimeout(() => {
      lastSaved.current = snapshot;
      if (!hasContent({ answers, predictions, confidences })) {
        clearDraft(storeKey);
        setDraftSaved(false);
        return;
      }
      if (writeDraft(storeKey, { answers, predictions, confidences })) {
        setDraftSaved(true);
        setStorageBlocked(false);
      } else {
        setDraftSaved(false);
        setStorageBlocked(true);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [storeKey, answers, predictions, confidences]);

  // A submitted sheet has no draft to keep, on this device or any other.
  useEffect(() => {
    if (data?.hasSubmitted) clearDraft(storeKey);
  }, [data?.hasSubmitted, storeKey]);

  if (loading) return <Spinner label="Loading the paper…" />;
  if (error) return <Page><ErrorNote error={error} /></Page>;

  if (data?.hasSubmitted) {
    return (
      <Page>
        <StatePanel
          icon="✅"
          tone="ok"
          title="Your sheet is already in"
          body="One submission per student keeps things fair — everyone gets exactly one say. Your answers are already shaping the class key."
        >
          <Link className="btn primary lg" to={`/exams/${examId}/results`}>
            See my estimated score <span className="arrow">→</span>
          </Link>
          <Link className="btn lg" to={`/exams/${examId}/disputes`}>
            ⚡ Disputed questions
          </Link>
        </StatePanel>
      </Page>
    );
  }

  if (!exam?.acceptingSubmissions) {
    return (
      <Page>
        <StatePanel
          icon="🔒"
          tone="warn"
          title="The submission window is closed"
          body="This exam is no longer accepting answers. You can still see the key and the questions the class is arguing about."
        >
          <Link className="btn primary lg" to={`/exams/${examId}/results`}>
            See the results <span className="arrow">→</span>
          </Link>
          <Link className="btn lg" to="/exams">
            ← Back to exams
          </Link>
        </StatePanel>
      </Page>
    );
  }

  const discardDraft = () => {
    clearDraft(storeKey);
    lastSaved.current = JSON.stringify([{}, {}, {}]);
    setAnswers({});
    setPredictions({});
    setConfidences({});
    setShowDraftNotice(false);
    setDraftSaved(false);
  };

  const focusCard = (number) => {
    const card = document.getElementById(`q-${number}`);
    if (!card) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  // Fifty questions is a lot of pointing. With a card focused, the option
  // keys answer it and the arrows walk the paper, so a whole sheet can be
  // filled without leaving the keyboard.
  const handleCardKey = (event, question, options) => {
    // A short-answer box and the confidence slider own their own keys.
    const tag = event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const index = questions.findIndex((q) => q.number === question.number);
    const step = (delta) => {
      const target = questions[index + delta];
      if (!target) return;
      event.preventDefault();
      focusCard(target.number);
    };

    if (event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'j') return step(1);
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.key === 'k') return step(-1);
    if (question.type === 'SHORT') return;

    if (event.key === '0' || event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      setAnswers((current) => {
        const next = { ...current };
        delete next[question.number];
        return next;
      });
      return;
    }

    // Either the option's position (1-9) or the option's own label (A-D).
    const byPosition = /^[1-9]$/.test(event.key) ? options[Number(event.key) - 1] : null;
    const byLabel = options.find((option) => String(option).toLowerCase() === event.key.toLowerCase());
    const picked = byPosition || byLabel;
    if (!picked) return;

    event.preventDefault();
    const clearing = answers[question.number] === picked;
    setAnswers((current) => ({ ...current, [question.number]: clearing ? '' : picked }));
    // Answering moves you on — that is the point of doing this from the
    // keyboard. Taking an answer back leaves you where you are.
    if (!clearing) step(1);
  };

  const submit = async (event) => {
    event.preventDefault();
    setSubmitError(null);
    setBusy(true);
    try {
      const payload = questions
        .filter((q) => answers[q.number])
        .map((q) => ({
          questionNumber: q.number,
          answer: answers[q.number],
          predictedMajority: exam.collectPredictions ? predictions[q.number] : undefined,
          confidence: confidences[q.number] || undefined
        }));
      if (payload.length === 0) {
        setSubmitError(new Error('Answer at least one question before submitting.'));
        setBusy(false);
        return;
      }
      await api.submit(examId, payload);
      clearDraft(storeKey);
      navigate(`/exams/${examId}/results`, { replace: true, state: { justSubmitted: true, answered: payload.length } });
    } catch (caught) {
      setSubmitError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <ExamTabs examId={examId} />
      <div className="hero-banner submit-hero">
        <div className="hero-content">
          <span className="eyebrow">{exam.courseCode} · answer sheet</span>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <h1 className="mb-0">{exam.title}</h1>
            <StatusBadge exam={exam} />
          </div>
          <p className="lede mb-0">
            Fill in what you remember — it's fine to skip questions. A blank helps more
            than a guess: guesses just add noise for everyone else's answers to work
            through.
          </p>

          <div className="mt-2">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small strong">
                {answeredCount} of {questions.length} answered
              </span>
              <span className="small muted">{progress}%</span>
            </div>
            <div className="progress-track mt-1">
              <motion.div
                className="progress-fill"
                initial={false}
                animate={{ width: `${progress}%` }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              />
            </div>
          </div>
        </div>
      </div>

      {showDraftNotice && (
        <div className="notice ok mt-2">
          <strong>Picked up where you left off.</strong> This sheet was saved in this
          browser {savedAgo(restoredAt)} and has not been submitted — nobody else can see
          it, and it is not counted until you submit.
          <div className="row mt-1">
            <button type="button" className="small" onClick={() => setShowDraftNotice(false)}>
              Got it
            </button>
            <button type="button" className="small subtle" onClick={discardDraft}>
              Start over
            </button>
          </div>
        </div>
      )}

      {storageBlocked && (
        <div className="notice warn mt-2">
          <strong>This browser will not let the page save your draft.</strong> A private
          window, or blocked site data, does that. Your answers are safe in this tab — but
          a reload would lose them, so submit before you close it.
        </div>
      )}

      {exam.collectPredictions && (
        <div className="notice mt-2">
          <strong>This exam also asks what you think most people picked.</strong> That
          helps catch cases where the popular answer is actually wrong — even a
          well-informed few can end up being right.
          <div className="row mt-1">
            <button type="button" className="small" onClick={() => setShowPredictions((v) => !v)}>
              {showPredictions ? 'Hide the prediction inputs' : 'Show the prediction inputs'}
            </button>
          </div>
        </div>
      )}

      <form onSubmit={submit}>
        <section className="qmap glass mt-2" aria-label="Question map">
          <div className="row between">
            <div>
              <h3 className="card-title">Question map</h3>
              <p className="card-sub">Tap a number to jump to it. Filled ones are answered.</p>
            </div>
            <span className="tiny muted">
              <span className="qmap-key answered" /> answered <span className="qmap-key" /> blank
            </span>
          </div>
          <div className="qmap-grid">
            {questions.map((question) => {
              const done = Boolean(answers[question.number]);
              return (
                <a
                  key={question.number}
                  href={`#q-${question.number}`}
                  className={`qmap-cell${done ? ' answered' : ''}`}
                  aria-label={`Question ${question.number}${done ? ', answered ' + answers[question.number] : ', blank'}`}
                >
                  {question.number}
                  {done && <span className="qmap-pick">{String(answers[question.number]).slice(0, 2)}</span>}
                </a>
              );
            })}
          </div>
          <p className="tiny muted mt-1 kbd-hint">
            Keyboard: click a question, then <kbd>1</kbd>–<kbd>4</kbd> or the option's own
            letter to answer, <kbd>↓</kbd> <kbd>↑</kbd> to move between questions,{' '}
            <kbd>0</kbd> to clear one.
          </p>
        </section>

        <motion.div
          className="grid cols-2 mt-2"
          initial="initial"
          animate="animate"
          variants={staggerContainer.variants}
        >
          {questions.map((question) => {
            const options = question.options?.length ? question.options : ['A', 'B', 'C', 'D'];
            const answered = Boolean(answers[question.number]);
            return (
              <motion.div
                key={question.number}
                id={`q-${question.number}`}
                className={`qcard${answered ? ' answered' : ''}`}
                variants={staggerItem}
                tabIndex={0}
                onKeyDown={(event) => handleCardKey(event, question, options)}
                aria-label={`Question ${question.number}`}
              >
                <div className="qcard-head">
                  <span className="qnum">Q{question.number}</span>
                  {question.topic && <Badge tone="neutral">{question.topic}</Badge>}
                  {answered && (
                    <button
                      type="button"
                      className="small subtle"
                      style={{ marginLeft: 'auto' }}
                      onClick={() => {
                        const next = { ...answers };
                        delete next[question.number];
                        setAnswers(next);
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
                {question.text && <p className="qtext">{question.text}</p>}

                {question.type === 'SHORT' ? (
                  <input
                    aria-label={`Your answer to question ${question.number}`}
                    placeholder="Type what you answered"
                    value={answers[question.number] || ''}
                    onChange={(event) =>
                      setAnswers({ ...answers, [question.number]: event.target.value })
                    }
                  />
                ) : (
                  <div className="options" role="group" aria-label={`Your answer to question ${question.number}`}>
                    {options.map((option) => (
                      <button
                        key={option}
                        type="button"
                        className="option"
                        aria-pressed={answers[question.number] === option}
                        onClick={() =>
                          setAnswers({
                            ...answers,
                            [question.number]: answers[question.number] === option ? '' : option
                          })
                        }
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                )}

                {exam.collectPredictions && showPredictions && question.type !== 'SHORT' && (
                  <>
                    <p className="sub-label">Which option do you think most people chose?</p>
                    <div
                      className="options"
                      role="group"
                      aria-label={`Predicted popular answer for question ${question.number}`}
                    >
                      {options.map((option) => (
                        <button
                          key={option}
                          type="button"
                          className="option prediction"
                          aria-pressed={predictions[question.number] === option}
                          onClick={() =>
                            setPredictions({
                              ...predictions,
                              [question.number]:
                                predictions[question.number] === option ? '' : option
                            })
                          }
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                <p className="sub-label">How sure are you? (optional)</p>
                <div className="slider-row">
                  <input
                    type="range"
                    min="0"
                    max="5"
                    step="1"
                    aria-label={`Confidence for question ${question.number}`}
                    value={confidences[question.number] || 0}
                    style={{ '--fill': `${((confidences[question.number] || 0) / 5) * 100}%` }}
                    onChange={(event) =>
                      setConfidences({ ...confidences, [question.number]: Number(event.target.value) })
                    }
                  />
                  <span className="slider-value">
                    {CONFIDENCE_LABELS[confidences[question.number] || 0]}
                  </span>
                </div>
              </motion.div>
            );
          })}
        </motion.div>

        <div className="sticky-actions">
          <Ring value={questions.length ? answeredCount / questions.length : 0} size={46} stroke={4} fontSize="0.7rem" />
          <div>
            <strong>
              {answeredCount} of {questions.length}
            </strong>{' '}
            answered <span className="muted small">({progress}%)</span>
            {exam.collectPredictions && (
              <span className="muted small"> · {predictedCount} predictions</span>
            )}
            {draftSaved && (
              <div className="tiny muted">Saved in this browser — safe to close the tab</div>
            )}
          </div>
          <div className="spacer" />
          {submitError && <ErrorNote error={submitError} />}
          <button className="primary lg" type="submit" disabled={busy || answeredCount === 0}>
            {busy ? (
              <>
                <span className="spinner" /> Submitting…
              </>
            ) : (
              <>
                Submit my answers <span className="arrow">→</span>
              </>
            )}
          </button>
        </div>
      </form>
    </Page>
  );
}

function StatePanel({ icon, tone, title, body, children }) {
  return (
    <motion.section
      className={`state-panel glass ${tone}`}
      initial={{ opacity: 0, y: 30, rotateX: -12, transformPerspective: 1000 }}
      animate={{ opacity: 1, y: 0, rotateX: 0 }}
      transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
    >
      <motion.span
        className="state-icon"
        aria-hidden="true"
        initial={{ scale: 0, rotate: -40 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 14, delay: 0.25 }}
      >
        {icon}
      </motion.span>
      <h1>{title}</h1>
      <p className="hero-lede">{body}</p>
      <div className="hero-actions">{children}</div>
    </motion.section>
  );
}
