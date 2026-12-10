#!/usr/bin/env python3
"""Replay the grade rules of docs/plans/2026-12-03-evolution-and-grades.md.

The plan lists what each scenario must give; the implementation ports these
scenarios as its unit tests. Rules (all constants live at the top):

  - Grades F < E < D < C < B < A. A grade is reached when the one-sided 95%
    Wilson lower bound of a dimension is at or above the grade's line, the
    dimension has the grade's minimum number of samples, and those samples
    fall on at least the grade's minimum number of different days.
  - The overall grade is the lower of the weighted bound (0.6 completion,
    0.4 fit) and the weaker dimension's grade plus one.
  - Upgrades look at real evidence only, and at how it is spread. Downgrades
    look at the upper bound over real evidence plus the start pseudo-counts,
    move one grade at a time, need the next grade's minimum of real samples,
    and never look at the days.
  - The start pseudo-counts are the start grade's minimum samples, counted as
    all-successful in both dimensions.
  - This script covers evidence that has both dimensions. A dimension with no
    applicable samples (a workflow run, a hand-off without a check count) does not
    cap the other in the host; growth-grade.js and its unit tests cover that rule.

Usage: python3 ds-bot/dev/grade-sim.py
"""

from math import sqrt

Z = 1.645
LINES = {"E": .50, "D": .60, "C": .70, "B": .80, "A": .90}
# 2026-12-10: 3/5/8/12/30 let a Bot climb F to A in one day. The old set stays here for the
# pace table at the end, which is what the pull request quotes.
MIN_SAMPLES = {"E": 6, "D": 12, "C": 24, "B": 50, "A": 120}
MIN_DAYS = {"E": 2, "D": 3, "C": 7, "B": 14, "A": 30}
OLD_MIN_SAMPLES = {"E": 3, "D": 5, "C": 8, "B": 12, "A": 30}
OLD_MIN_DAYS = {"E": 0, "D": 0, "C": 0, "B": 0, "A": 0}
ORDER = ["F", "E", "D", "C", "B", "A"]
INDEX = {grade: i for i, grade in enumerate(ORDER)}
WINDOW_DAYS = 180

# The rules in force; a pace run swaps in the old set.
RULES = {"samples": MIN_SAMPLES, "days": MIN_DAYS}


def wilson(successes, samples):
    if samples == 0:
        return 0.0, 1.0
    share = successes / samples
    scale = 1 + Z * Z / samples
    center = (share + Z * Z / (2 * samples)) / scale
    half = Z * sqrt(share * (1 - share) / samples + Z * Z / (4 * samples * samples)) / scale
    return max(0.0, center - half), min(1.0, center + half)


def grade_at(bound, samples=None, days=None):
    grade = "F"
    for candidate in ORDER[1:]:
        enough = (samples is None or samples >= RULES["samples"][candidate]) \
            and (days is None or days >= RULES["days"][candidate])
        if bound >= LINES[candidate] and enough:
            grade = candidate
    return grade


def next_grade(grade):
    return ORDER[min(INDEX[grade] + 1, len(ORDER) - 1)]


def lower_target(completion_ok, completion_n, fit_ok, fit_n, days):
    completion_lb, _ = wilson(completion_ok, completion_n)
    fit_lb, _ = wilson(fit_ok, fit_n)
    samples = min(completion_n, fit_n)
    weakest = grade_at(min(completion_lb, fit_lb), samples, days)
    return min(grade_at(.6 * completion_lb + .4 * fit_lb, samples, days), next_grade(weakest), key=INDEX.get)


def upper_target(completion_ok, completion_n, fit_ok, fit_n, pseudo):
    _, completion_ub = wilson(completion_ok + pseudo, completion_n + pseudo)
    _, fit_ub = wilson(fit_ok + pseudo, fit_n + pseudo)
    weakest = grade_at(min(completion_ub, fit_ub))
    return min(grade_at(.6 * completion_ub + .4 * fit_ub), next_grade(weakest), key=INDEX.get)


class Bot:
    def __init__(self, start="F"):
        self.grade = start
        self.pseudo = RULES["samples"].get(start, 0)
        self.log = []  # (day, completion_ok, fit_ok)

    def counts(self, day):
        window = [e for e in self.log if day - e[0] <= WINDOW_DAYS]
        completion_ok = sum(e[1] for e in window)
        fit_ok = sum(e[2] for e in window)
        return completion_ok, len(window), fit_ok, sum(1 for e in window if e[2] is not None), len({e[0] for e in window})

    def evaluate(self, day):
        completion_ok, completion_n, fit_ok, fit_n, days = self.counts(day)
        lower = lower_target(completion_ok, completion_n, fit_ok, fit_n, days)
        upper = upper_target(completion_ok, completion_n, fit_ok, fit_n, self.pseudo)
        if INDEX[lower] > INDEX[self.grade]:
            self.grade = lower
            return True
        below = ORDER[INDEX[self.grade] - 1] if self.grade != "F" else None
        if below and INDEX[upper] < INDEX[self.grade] and completion_n >= RULES["samples"][below]:
            self.grade = below
            return True
        return False


def run(start, outcomes, label, start_day=0, per_day=1, quiet=False):
    bot = Bot(start)
    changes = []
    for i, outcome in enumerate(outcomes, 1):
        day = start_day + (i - 1) // per_day + 1
        bot.log.append((day, outcome[0], outcome[1]))
        before = bot.grade
        if bot.evaluate(day):
            changes.append(f"{i}:{before}>{bot.grade}")
    if quiet:
        return bot
    print(f"  {label:<52} {start} -> {bot.grade}   {' '.join(changes) or 'no change'}")
    return bot


OK = (1, 1)
FAIL = (0, 1)
DIRTY = (1, 0)
BAD = (0, 0)


def spread(numerator, denominator, count):
    # exactly numerator/denominator of the units succeed, spread evenly; both
    # dimensions move together (a failed unit is also not fit-clean)
    return [OK if (k * numerator) % denominator < numerator else BAD for k in range(count)]


def pace(rules, per_day, target, units=600):
    """The first day the grade reaches `target` with every unit clean at `per_day` a day."""
    global RULES
    kept, RULES = RULES, rules
    try:
        bot = Bot("F")
        for i in range(1, units + 1):
            day = (i - 1) // per_day + 1
            bot.log.append((day, 1, 1))
            bot.evaluate(day)
            if INDEX[bot.grade] >= INDEX[target]:
                return day
        return None
    finally:
        RULES = kept


def main():
    print("all or nothing")
    run("F", [OK] * 400, "F start, every unit clean")
    run("B", [OK] * 400, "B start, every unit clean")
    run("B", [FAIL] * 90, "B start, every unit fails")
    run("B", [DIRTY] * 90, "B start, fit never clean")
    run("A", [BAD] * 60, "A start, everything fails")
    print("success rates (a failed unit is also not fit-clean, 400 units)")
    for numerator, denominator in ((1, 2), (7, 10), (17, 20), (9, 10), (93, 100), (19, 20)):
        label = f"F start, success rate {100 * numerator // denominator}%"
        run("F", spread(numerator, denominator, 400), label)
    run("F", [OK if (k * 9) % 10 < 9 else FAIL for k in range(400)], "F start, success rate 90%, fit always clean")
    print("good then bad (a start grade's pseudo-counts are its own minimum)")
    run("F", [OK] * 80 + [FAIL] * 40, "F start, 80 clean then failures")
    run("F", [OK] * 130 + [FAIL] * 5, "F start, 130 clean then 5 failures (A holds)")
    run("F", [OK] * 130 + [FAIL] * 40, "F start, 130 clean then 40 failures")
    run("B", [OK] * 60 + [BAD] * 60, "B start, 60 clean then everything fails")
    print("idle (real evidence leaves the window)")
    bot = Bot("B")
    for k in range(1, 61):
        bot.log.append((k, 1, 1))
    bot.evaluate(60)
    before = bot.grade
    bot.evaluate(260)
    print(f"  {'B start, 60 clean then idle 200 days':<52} {before} -> {bot.grade}")
    for k in range(1, 81):
        bot.log.append((260 + k, 0, 1))
        bot.evaluate(260 + k)
    print(f"  {'then 80 failures in a row':<52} -> {bot.grade}")
    print("flapping")
    run("B", [OK, FAIL] * 120, "B start, alternating clean and failed")
    run("F", ([OK] * 5 + [FAIL]) * 80, "F start, one failure in six")
    print("lopsided")
    run("F", [OK] * 120 + [DIRTY] * 80, "F start, 120 clean then fit dirty")
    run("B", [DIRTY] * 60 + [OK] * 120, "B start, fit dirty 60 then clean 120")
    print("one day cannot buy a grade (the day bar)")
    run("F", [OK] * 60, "F start, 60 clean all on day 1", per_day=60)
    run("F", [OK] * 60, "F start, 60 clean at 20 a day", per_day=20)
    print("pace: first day the grade shows, every unit clean")
    print(f"  {'units/day':>12} {'B old':>7} {'B new':>7} {'A old':>7} {'A new':>7}")
    old = {"samples": OLD_MIN_SAMPLES, "days": OLD_MIN_DAYS}
    new = {"samples": MIN_SAMPLES, "days": MIN_DAYS}
    for per_day in (1, 2, 3, 5, 10):
        print(f"  {per_day:>12} {pace(old, per_day, 'B'):>7} {pace(new, per_day, 'B'):>7} "
              f"{pace(old, per_day, 'A'):>7} {pace(new, per_day, 'A'):>7}")


if __name__ == "__main__":
    main()
