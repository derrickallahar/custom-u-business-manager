# Administrator-only missed-question review

In HR & time clock → Training, open a course edition, choose View team progress and results, expand Test attempt history, and choose Review missed questions on an attempt with missed answers. An administrator sees only the missed questions and their selected and correct responses, including passing attempts with errors. HR managers retain aggregate reporting; learners see no new data. Scores, existing courses, assignments, CSV, private reminders and cooldowns are unchanged.

The review endpoint fetches a single attempt against its frozen course edition. It denies non-admin and ended sessions and returns no question details if the stored grade cannot be reconciled. The browser uses text nodes and does not load these details until requested. The response is private and not cached.

Deployment: apply the guarded SQL to the verified 157 training routine and deploy the paired web code from main. Either can arrive first without opening access or changing existing report results, but keep verification pending until both are present. Do not publish or assign the six review drafts. Run a fictional SQL role and grade test and the UI fixture before release. If restoring, use the previously verified 157 body, not the historical seed.
