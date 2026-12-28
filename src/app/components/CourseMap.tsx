import { Fragment } from "react";
import { perCourse, useCourse } from "../../course/current";
import { allSections, chapterInText, chapterLabel, sectionsOfTrack, type Located } from "../../course/lookup";
import type { Chapter, Unit } from "../../course/types";
import { lessonsText, unitCount } from "../courseProgress";
import { firstOpen } from "../studied";
import { isComplete, summarize, summaryLabel } from "../retrieval";
import { practiceLabel, practiceOfChapter, practiceOfSection } from "../exercises/status";
import { examPool, examPoolOf } from "../../course/pool";
import { examLabel, examReady } from "../exams";
import { examHref, lessonHref, officeHoursHref, practiceHref, reviewHref, toolkitHref } from "../routing";
import type { ReviewToday } from "../useReview";
import { AdvicePanel } from "./AdvicePanel";
import type { Exams } from "../useExams";
import type { Progress } from "../useProgress";

/** The units that have an exam. */
const withExam = perCourse(({ units }) => {
  const pool = examPool();
  return new Set(units.filter((u, i) => examReady(examPoolOf(u, pool), i)).map((u) => u.id));
});

const hasOptional = (u: Unit): boolean => u.chapters.some((c) => c.sections.some((s) => s.optional));

function ChapterList({ unit, chapter, progress }: { unit: Unit; chapter: Chapter; progress: Progress }) {
  const practice = practiceOfChapter(chapter, progress.units[unit.id]);
  return (
    <section className="chapter">
      {chapter.title !== unit.title && (
        <h3>
          {chapterLabel(chapter)}: {chapter.title}
        </h3>
      )}
      {chapter.sections.length > 0 && (
        <ol className="section-list">
          {chapter.sections.map((s) => {
            const sum = summarize(s, progress.units[unit.id]);
            const done = practiceOfSection(s, progress.units[unit.id]);
            return (
              <li key={s.id} data-lesson-read={sum.state === "read" ? "" : undefined}>
                <a className="section-link" href={lessonHref(s.slug)}>
                  <span className="section-title">{s.title}</span>
                  <span className="section-meta">
                    {s.optional && <span className="section-optional">Optional</span>}
                    <span className="section-ref">{s.ref}</span>
                    {sum.state === "read" && sum.answered > 0 && <span className="section-state section-read">Read</span>}
                    <span className={`section-state section-${isComplete(sum) ? "done" : sum.state}`}>{summaryLabel(sum)}</span>
                    {done.done + done.attempted > 0 && (
                      <span className="section-practice">
                        Practice {done.done} of {done.total}
                      </span>
                    )}
                  </span>
                </a>
              </li>
            );
          })}
          {practice.total > 0 && (
            <li>
              <a className="section-link practice-link" href={practiceHref(chapter)}>
                <span className="section-title">Practice for {chapterInText(chapter)}</span>
                <span className="section-meta">
                  <span className={`section-state${practice.done === practice.total ? " section-done" : ""}`}>{practiceLabel(practice)}</span>
                </span>
              </a>
            </li>
          )}
        </ol>
      )}
      {chapter.planned.length > 0 && (
        <ul className="section-list planned">
          {chapter.planned.map((s) => (
            <li key={s.title}>
              <span className="section-title">{s.title}</span>
              <span className="section-meta">
                <span className="section-ref">{s.ref}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The home view: every unit, chapter and section, with the student's progress. */
export function CourseMap({ progress, exams, due, review, cardsFailed, cardCount, unknown }: { progress: Progress; exams: Exams; due: number | null; review: ReviewToday; cardsFailed: boolean; cardCount: number; unknown?: string }) {
  const { units, words, tracks = {}, toolkit } = useCourse();
  /** Where to go on in these lessons, and whether any of them has been begun. */
  const wayOn = (of: readonly Located[]) => ({
    started: of.some((l) => summarize(l.section, progress.units[l.unit.id]).state !== "not-started"),
    next: firstOpen(of, progress.units),
  });
  const { started, next: nextUp } = wayOn(allSections());
  // A part of the course that needs nothing from what comes before it has a way in of its own.
  const ways = Object.entries(tracks).flatMap(([id, { wayIn }]) => (wayIn ? [{ id, wayIn, ...wayOn(sectionsOfTrack(id)) }] : []));
  // The lesson that the recommendation names is not offered a second time below it. Until the cards are known there is no recommendation, only the way on.
  const { next: toStudy, advice } = review;
  const advised = due !== null && (advice.first === "lesson" || advice.second === "lesson") ? toStudy : null;
  const now = due !== null && (
    <AdvicePanel
      advice={advice}
      cards={review.cards.length}
      minutes={review.minutes(review.cards)}
      lesson={advised && { id: advised.section.id, words: started ? "Continue" : "Start", className: advised === nextUp ? "map-continue" : "map-continue-track" }}
    />
  );
  return (
    <div className="map">
      <header className="map-head">
        <h1 tabIndex={-1}>Course map</h1>
        {unknown !== undefined && <p className="notice">There is no page at that address. Here is the course map instead.</p>}
        {/* Who has begun is here for what to do now, and needs no introduction to the course above it. */}
        {started && now}
        <p className="lede">
          {words.lede}
        </p>
        {!started && now}
        {nextUp && nextUp !== advised && (
          <a className={`btn ${advised ? "" : "btn-primary "}map-continue`} href={lessonHref(nextUp.section.slug)}>
            {started ? "Continue" : "Start"}: {nextUp.section.title}
          </a>
        )}
        {ways.map(
          (w) =>
            w.next &&
            w.next !== nextUp &&
            w.next !== advised && (
              <a key={w.id} className="btn map-continue-track" href={lessonHref(w.next.section.slug)}>
                {w.started ? "Continue" : "Start"} {w.wayIn}: {w.next.section.title}
              </a>
            ),
        )}
        {progress.oldMarks && (
          <div className="marks-note" data-marks-note="">
            <p>
              Lessons are now marked as read only by you. Until now the page did it at the end of the text, so some of your marks may be on
              lessons that you only skimmed. To take one back, open the lesson and tap “Read ✓ · undo”.
            </p>
            <button type="button" className="btn btn-small" onClick={progress.keepOldMarks}>
              OK
            </button>
          </div>
        )}
        <ul className="map-today" aria-label={toolkit ? "Review, office hours and toolkit" : "Review and office hours"}>
          <li>
            <a className="section-link today-link" href={reviewHref} data-due={due ?? "unknown"}>
              <span className="section-title">Review</span>
              <span className="section-meta">
                <span className={`section-state${due !== null && due > 0 ? " map-due" : ""}`}>
                  {due === null ? (cardsFailed ? "Your review cards could not be loaded" : "Looking for your review cards…") : due > 0 ? `${due} ${due === 1 ? "card" : "cards"} for today` : review.done > 0 ? "Done for today" : cardCount > 0 ? `Nothing due today. ${cardCount} ${cardCount === 1 ? "card" : "cards"} in all` : "No cards yet. What you miss comes back here"}
                </span>
              </span>
            </a>
          </li>
          <li>
            <a className="section-link today-link" href={officeHoursHref}>
              <span className="section-title">Office hours</span>
              <span className="section-meta">
                <span>Ask anything, and find every question you have saved</span>
              </span>
            </a>
          </li>
          {toolkit && (
            <li>
              <a className="section-link today-link" href={toolkitHref}>
                <span className="section-title">Toolkit</span>
                <span className="section-meta">
                  <span>{toolkit.onMap}</span>
                </span>
              </a>
            </li>
          )}
        </ul>
      </header>

      {units.map((unit, i) => {
        const written = unit.chapters.some((c) => c.sections.length > 0);
        const track = unit.track && unit.track !== units[i - 1]?.track ? tracks[unit.track] : null;
        return (
          <Fragment key={unit.id}>
          {track && (
            <header className="track-head" data-track={unit.track}>
              <h2>{track.title}</h2>
              <p className="lede">{track.about}</p>
              {track.shortWay && units.some((u) => u.track === unit.track && hasOptional(u)) && (
                <p className="unit-about" data-short-way="">
                  {track.shortWay}
                </p>
              )}
            </header>
          )}
          <section className="unit" aria-labelledby={`unit-${unit.id}`}>
            <div className="unit-head">
              <h2 id={`unit-${unit.id}`} tabIndex={-1}>
                Unit {unit.number}: {unit.title}
              </h2>
              {written && (progress.load === "loaded" || progress.load === "off") && (
                <p className="unit-later" data-unit-read={unit.id}>
                  {lessonsText(unitCount(unit, progress.units[unit.id]))} read
                </p>
              )}
              {unit.about && <p className="unit-about">{unit.about}</p>}
              {hasOptional(unit) && <p className="unit-about">Lessons marked Optional can be left out: no later lesson needs them.</p>}
              {!written && <p className="unit-later">Coming in a later version. These are the planned lessons.</p>}
            </div>
            {unit.chapters.map((c) => (
              <ChapterList key={c.id} unit={unit} chapter={c} progress={progress} />
            ))}
            {withExam().has(unit.id) && (
              <ul className="section-list unit-exam">
                <li>
                  <a className="section-link exam-link" href={examHref(unit)}>
                    <span className="section-title">Unit {unit.number} exam</span>
                    <span className="section-meta">
                      <span>10 questions, no hints</span>
                      <span className={`section-state${exams.byUnit[unit.id]?.results.length ? " section-done" : ""}`}>{examLabel(exams.byUnit[unit.id], exams.known)}</span>
                    </span>
                  </a>
                </li>
              </ul>
            )}
          </section>
          </Fragment>
        );
      })}
    </div>
  );
}
