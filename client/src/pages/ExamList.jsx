
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { api } from '../api/client.js';
import { useAsync } from '../api/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import {
  Bleed,
  AnimatedNumber,
  Badge,
  ErrorNote,
  Page,
  Ring,
  Section,
  Spinner,
  StatusBadge,
  Tilt,
  formatDate
} from '../components/ui.jsx';
import { staggerContainer, staggerItem } from '../components/motion.js';


const FILTERS = [
  { key: 'ALL', label: 'All', match: () => true },
  { key: 'OPEN', label: 'Open', match: (exam) => exam.acceptingSubmissions },
  { key: 'TODO', label: 'Needs my sheet', match: (exam) => exam.acceptingSubmissions && !exam.hasSubmitted },
  { key: 'MINE', label: 'I submitted', match: (exam) => exam.hasSubmitted },
  { key: 'CLOSED', label: 'Closed', match: (exam) => !exam.acceptingSubmissions }
];

const SORTS = {
  // Default, because the only deadline a student has on this page is the one
  // that is about to pass. Open papers first, soonest to close at the top.
  CLOSING: {
    label: 'Closing soonest',
    compare: (a, b) =>
      Number(b.acceptingSubmissions) - Number(a.acceptingSubmissions) ||
      new Date(a.closesAt) - new Date(b.closesAt)
  },
  SHEETS: { label: 'Most sheets in', compare: (a, b) => (b.submissionCount || 0) - (a.submissionCount || 0) },
  NEWEST: { label: 'Recently added', compare: (a, b) => new Date(b.createdAt) - new Date(a.createdAt) },
  TITLE: { label: 'Course code', compare: (a, b) => String(a.courseCode).localeCompare(String(b.courseCode)) }
};

const haystack = (exam) => `${exam.courseCode} ${exam.title} ${exam.subject}`.toLowerCase();

export default function ExamList() {
  const { isAdmin } = useAuth();
  const { data, error, loading, reload } = useAsync(() => api.exams(), []);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [sort, setSort] = useState('CLOSING');

  const exams = data?.exams || [];

  // Search first, then the status chips, so each chip's count reflects what
  // the search has already narrowed to rather than the whole list.
  const searched = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return exams;
    const terms = needle.split(/\s+/);
    return exams.filter((exam) => {
      const text = haystack(exam);
      return terms.every((term) => text.includes(term));
    });
  }, [exams, query]);

  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.key, searched.filter(f.match).length])),
    [searched]
  );

  const visible = useMemo(() => {
    const rule = FILTERS.find((f) => f.key === filter) || FILTERS[0];
    return searched.filter(rule.match).sort(SORTS[sort].compare);
  }, [searched, filter, sort]);

  if (loading) return <Spinner label="Loading exams…" />;

  const answersCollected = exams.reduce((sum, exam) => sum + (exam.submissionCount || 0), 0);
  const questionsCovered = exams.reduce((sum, exam) => sum + (exam.questionCount || 0), 0);
  const mine = exams.filter((exam) => exam.hasSubmitted).length;
  const filtering = Boolean(query.trim()) || filter !== 'ALL';
  // The participation ring compares a paper against the busiest one on the
  // whole list, not against whatever the current filter left behind.
  const peak = Math.max(...exams.map((exam) => exam.submissionCount || 0), 1);

  const tiles = [
    { icon: '📝', value: exams.length, label: 'Exams on PaperTruth', accent: 'var(--brand)' },
    { icon: '👥', value: answersCollected, label: 'Answer sheets pooled', accent: 'var(--accent)' },
    { icon: '❓', value: questionsCovered, label: 'Questions covered', accent: 'var(--method-sp)' },
    { icon: '✅', value: mine, label: 'You have submitted', accent: 'var(--ok)' }
  ];

  return (
    <Page className="p-exams">
      <header className="page-head">
        <span className="section-kicker">Your papers</span>
        <h1>Exams</h1>
        {isAdmin && (
          <div className="hero-actions mt-2">
            <Link className="btn primary" to="/admin/exams/new">
              + New exam
            </Link>
          </div>
        )}
      </header>

      <Bleed cut className="stat-bleed">
      <motion.div className="stat-strip" initial="initial" animate="animate" variants={staggerContainer.variants}>
        {tiles.map((tile) => (
          <Tilt key={tile.label} className="stat-tile" variants={staggerItem} style={{ '--tile-accent': tile.accent }}>
            <span className="stat-tile-icon" aria-hidden="true">
              {tile.icon}
            </span>
            <span className="stat-tile-value">
              <AnimatedNumber value={tile.value} />
            </span>
            <span className="stat-tile-label">{tile.label}</span>
          </Tilt>
        ))}
      </motion.div>
      </Bleed>

      <ErrorNote error={error} onRetry={reload} />

      <Section
        id="exams"
        align="left"
        variant="wipeSide"
        kicker="Available"
        title="Pick an exam"
        lead="Open ones are still collecting answers. Closed ones already have a key you can score yourself against."
      >
        {exams.length === 0 && !error && (
          <div className="empty">
            No exams yet.
            {isAdmin ? (
              <>
                {' '}
                <Link to="/admin/exams/new">Create one</Link>, or run <code>npm run simulate</code> in{' '}
                <code>server/</code> to seed a 150-respondent demo.
              </>
            ) : (
              ' Ask the exam cell to open one.'
            )}
          </div>
        )}

        {exams.length > 0 && (
          <div className="list-toolbar">
            <div className="search-field">
              <span aria-hidden="true">🔍</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Course code, title or subject"
                aria-label="Search exams"
              />
              {query && (
                <button type="button" className="small subtle" onClick={() => setQuery('')}>
                  Clear
                </button>
              )}
            </div>

            <div className="chip-row" role="group" aria-label="Filter exams">
              {FILTERS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className={`chip${filter === option.key ? ' active' : ''}`}
                  aria-pressed={filter === option.key}
                  disabled={counts[option.key] === 0 && filter !== option.key}
                  onClick={() => setFilter(option.key)}
                >
                  {option.label}
                  <span className="chip-count">{counts[option.key]}</span>
                </button>
              ))}
            </div>

            <label className="sort-field">
              <span className="tiny muted">Sort</span>
              <select value={sort} onChange={(event) => setSort(event.target.value)}>
                {Object.entries(SORTS).map(([key, option]) => (
                  <option key={key} value={key}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {filtering && exams.length > 0 && (
          <p className="tiny muted list-count" role="status">
            Showing {visible.length} of {exams.length} {exams.length === 1 ? 'paper' : 'papers'}
          </p>
        )}

        {exams.length > 0 && visible.length === 0 && (
          <div className="empty">
            Nothing matches that.{' '}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setQuery('');
                setFilter('ALL');
              }}
            >
              Clear the search and filters
            </button>
          </div>
        )}

        <motion.div
          className="grid cols-2"
          initial="initial"
          whileInView="animate"
          viewport={{ once: true, margin: '-60px' }}
          variants={staggerContainer.variants}
        >
          {visible.map((exam) => {
            const participation = (exam.submissionCount || 0) / peak;
            return (
              <Tilt as="article" key={exam.id} className="exam-card" max={6} variants={staggerItem}>
                <div className="exam-card-top">
                  <span className="exam-code">{exam.courseCode}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h3>{exam.title}</h3>
                    <p className="exam-sub">{exam.subject}</p>
                  </div>
                  <StatusBadge exam={exam} />
                </div>

                <div className="exam-facts">
                  <div className="exam-fact">
                    <b>
                      <AnimatedNumber value={exam.questionCount} />
                    </b>
                    <span>Questions</span>
                  </div>
                  <div className="exam-fact">
                    <b>
                      <AnimatedNumber value={exam.submissionCount} />
                    </b>
                    <span>Sheets in</span>
                  </div>
                  <div className="exam-fact">
                    <b>
                      +{exam.markingScheme.correctMarks}
                      {exam.markingScheme.negativeMarks > 0 ? `/−${exam.markingScheme.negativeMarks}` : ''}
                    </b>
                    <span>Marking</span>
                  </div>
                </div>

                <div className="row" style={{ gap: 14 }}>
                  <Ring value={participation} size={52} color="var(--brand)" label={`${exam.submissionCount}`} fontSize="0.74rem" />
                  <div className="small muted" style={{ flex: 1, minWidth: 0 }}>
                    <div>
                      {exam.hasSubmitted ? 'Your sheet is in the pool.' : 'Your sheet is not in yet.'}
                    </div>
                    <div className="tiny">closes {formatDate(exam.closesAt)}</div>
                  </div>
                </div>

                <div className="row" style={{ gap: 6 }}>
                  {exam.hasSubmitted && <Badge tone="ok">✓ Submitted</Badge>}
                  {exam.collectPredictions && <Badge tone="info">Asks what others picked</Badge>}
                  {exam.isSimulated && <Badge tone="neutral">Demo cohort</Badge>}
                </div>

                <div className="exam-actions">
                  {!exam.hasSubmitted && exam.acceptingSubmissions ? (
                    <Link className="btn primary" to={`/exams/${exam.id}/submit`}>
                      Add my answers <span className="arrow">→</span>
                    </Link>
                  ) : null}
                  <Link className="btn" to={`/exams/${exam.id}/results`}>
                    📊 My results
                  </Link>
                  <Link className="btn" to={`/exams/${exam.id}/disputes`}>
                    ⚡ Disputed
                  </Link>
                  {isAdmin && (
                    <>
                      <Link className="btn" to={`/admin/exams/${exam.id}/monitor`}>
                        Live monitor
                      </Link>
                      <Link className="btn" to={`/admin/exams/${exam.id}/analytics`}>
                        Analytics
                      </Link>
                    </>
                  )}
                </div>
              </Tilt>
            );
          })}
        </motion.div>
      </Section>

    </Page>
  );
}
