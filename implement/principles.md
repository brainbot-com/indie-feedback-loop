# Coding principles

Based on bb principles 0.1.0 (bb-devkit `b921258`); the ids name its rules.

Apply them to the code your change adds or touches, for a bug fix and for a
feature alike. They do not widen the task: if following one would mean
changing code the issue is not about, leave that code and name it under
`## Open points`. Do the same with existing defects you notice: report them,
do not fix them.

## The change

- **G3 failures:** handle each failure on purpose: what the caller gets, what
  is logged, what state is left. Every wait, retry or loop that can block has
  a limit.
- **G9 values:** absent, null, empty and zero are different cases when they
  mean different things; handle each one.
- **G10 partial results:** handle paginated, truncated and incomplete results;
  never treat the first page as all of it.
- **G11, G12 resources and state:** release what you open on success, error
  and cancellation. When an operation can partly succeed, leave related state
  consistent: one transaction, or undo the part that was done.
- **G13, AR9 repeated work:** work that is queued, scheduled or retried
  survives a restart and a duplicate: its effect is safe to repeat, or the
  duplicate is detected.
- **S1 input:** validate untrusted input where it enters (request bodies,
  query strings, headers, files, model and tool output): type, range, size
  and format. A type annotation or a comment is not validation.
- **S2 access:** a new or changed endpoint checks who the user is and that
  they may act on that object.
- **S4 sensitive data:** keep secrets, tokens, passwords and personal data out
  of logs, error messages and responses.
- **S5 outbound requests:** validate a destination that a user or a model can
  influence, and give every request a timeout.
- **S8 injection:** never build a shell command, SQL or a header from strings;
  use parameters and argument lists, and encode output for its context (HTML,
  header, URL).
- **S9 paths and data:** resolve file paths and check them against an allowed
  root; parse only data formats.
- **AR8 errors across boundaries:** translate an error for the caller; keep
  the cause in the log, not in the response.
- **AR10, AR13 contracts and stored data:** when a feature changes an API, a
  stored format or a schema, existing data and existing callers keep working,
  or are migrated in the same change, and the docs that describe it are
  updated.
- **AR11, G6 one definition, nothing speculative:** reuse the existing
  definition of a fact, default or limit instead of copying it. Add an
  abstraction only for what this change needs now.
- **A1, A9 agents in the app:** when the change touches the app's own agents
  or their prompts, enforce permissions and limits in code, not in prompt
  text.
- **U2, U3, U4, U6 user interface:** a change users see handles the loading,
  empty, error and success states; prevents a second submit while a request
  runs; works with the keyboard and has accessible names; and follows the
  app's translations (no hard-coded text where the app translates).
- **G7, N3, N6 names and comments:** names say what a value is, including its
  unit. Comments explain why a choice was made, not what the code does.

## The tests

- **T2:** test the behaviour through the interface the issue is about (the
  HTTP route, the exported function), not internal details.
- **T3:** besides the main case, cover the failure and boundary cases your
  change handles: missing, empty, wrong type, too large, not allowed, a
  dependency that fails.
- **T4:** tests are deterministic: control time, randomness and outside
  services with stand-ins.
- **T7:** every assertion can fail. Write expected values out; never compute
  them with the code under test.

## The summary

- **G8:** under `## How it was checked`, say which commands you ran and their
  results, and keep what you ran apart from what you only read. Under
  `## Open points`, name remaining doubts, places outside the issue where a
  principle would also apply, and existing defects you noticed.
