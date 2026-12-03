# Analysis engine integration

The PWA loads the scheduler through `window.NCUAnalysisEngine`. The API adapter in
`dist/planner-api.js` uses same-origin paths under `/api/` for the scheduler
and `/api/v1/` for the syllabus service. Open `/planner/` on the Node server. Its `analyzePlan` method
accepts the scheduler request directly and calls the optional progress callback
with the latest stage message. The server selects Gemini or Groq for initial planning and single-course regeneration using `PLANNER_LLM`. In `auto` mode it can retry the current request on Groq. The client uses the same routes and never needs either API key.

```js
const result = await window.NCUAnalysisEngine.analyzePlan({
  user_id,
  scope: { from, to, course_keys },
}, message => { statusElement.textContent = message; });
```

A response with `schedule` contains the plan, tasks and schedule blocks. A
`needs_decision` response contains a draft ID and capacity shortfalls. Decisions,
adjustments, completion reports and history use the scheduler routes documented
in the scheduler worktree's `doc/interface.md`.

If the scheduler or syllabus service is unavailable, the PWA displays a retry action.
A generation failure keeps the planning settings and scope on screen. The service
worker caches only the app shell. Requests for plans, courses and account data
always go to the same-origin API.
