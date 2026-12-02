# Training retake rule (release 157)
- A failed quiz blocks lessons, question bodies, the app-generated guide PDF and new attempts for that signed-in learner and exact edition. It does not invalidate earlier completion. Files already downloaded cannot be revoked.
- The server checks 24 elapsed hours from the failure. The learner sees only the overall score and the unlock time in Nassau. The private Training-page reminder is available on the next visit after unlock, links to the course and has no score. It is not a chat, push, or email notification.
- General staff training keeps its existing pass mark. All seven prepared equipment courses have 100%. No course content, assignment or payroll changes are part of this code release.
- Approved video URLs are rendered as links with safe defaults. Other text remains plain text.

## Safe rollout
1. Use a disposable training test copy or a staging app with the training feature and its 127 database schema. Verify the SQL boundary, route and employee UI including the guide path, failure status, private reminder, and a second staff account. No real staff attempts.
2. Publish the compatible training web assets in the verified live app (including the Python guide guard and browser reminder). The UI still handles the old database until the migration is applied. **Do not apply the migration ahead of the web app:** old Training JS does not support the locked response. Verify the new script is being served from the live app before applying the training-only SQL.
3. Apply the new migration and verify the deployed schema and Training app without doing a live employee test. Only then publish the seven checked equipment modules. Keep manager answer keys private and assignments empty. No test accounts or course content are introduced by the migration.
4. If rolling back, restore the original training RPC from migration 127 before rolling back the new web code. Do not rerun the historical seed or remove staff attempts and course records. Acknowledgement records are UI state only; a backup restored without the new acknowledgement table data can redisplay an unexpired relevant reminder.

## Automated checks
From repo root with PGlite and jsdom installed: `node tests/test_training_sql_157.mjs` and `node tests/test_training_ui_157.mjs`. Optionally pass the private course pack file path to the SQL check; never include that file in the source repo.
