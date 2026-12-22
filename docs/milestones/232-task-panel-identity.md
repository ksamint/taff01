# 232 · One panel per task feature

The Links, Log time, Agent execution policy and acceptance criteria panels
in task detail now have distinct keys. The earlier panels shared the task
ID, so resolving permissions and inserting another panel could leave
duplicate controls. Changing tasks still discards the previous local state.

The browser suite exposed duplicate Links and Log time controls. The
task-owner test now checks for exactly one of each alongside the policy.
All 12 task detail, links, time tracking and policy tests passed on mobile
in English, Simplified Chinese and Traditional Chinese. No access or storage
changes. Live execution remains subject to the dependencies in milestone 230.
