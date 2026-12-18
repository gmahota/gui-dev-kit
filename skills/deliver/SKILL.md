---
name: deliver
description: Implement a task through the kit's evidence loop - acceptance criteria that end in a run command, run them red first, change the code until gdk task run passes them, then hand over for independent review. Use for any non-trivial change in a project with a gdk.json.
argument-hint: "<task id, or a title for a new task>"
---

# Deliver a task with evidence

## Running gdk

Use `gdk` in the Bash tool; the plugin puts it on the PATH. If it is not found (another shell, or an older Claude Code), run `node "${CLAUDE_PLUGIN_ROOT}/bin/gdk.mjs"` with the same arguments. Report real output; never claim a command passed without running it.

The person who does the work does not decide that it is done. The criteria decide, and another reviewer confirms.

1. **The task.** If $ARGUMENTS is a number, open `docs/tasks/<id>-*.md`. Otherwise create one with `gdk new task "<title>"`. Fill in Goal and Scope with the user. Set `implementer:` in the header to who is doing the work (for example `claude-code`).
2. **Criteria.** Write each checkable criterion so it ends with the command that proves it: `- [ ] Expired links are rejected \`run: npm test -- reset/expired\``. Exit 0 means it holds. Write the test first when the command is a test. Criteria without a command are manual and are for the reviewer.
3. **Red first.** Run `gdk task run <id>` before changing code. Every new criterion should fail; one that already passes does not test the change.
4. **Work.** Make the smallest change that satisfies the criteria, then `gdk task run <id>` again.
   - Exit 3 means the code has not changed since the last failure: change something real. Use `--force "<reason>"` only when the failure was not the code's fault, and give the reason.
   - If the kit says the same error came back, the change did not reach the cause. Find the cause before the next attempt.
   - Exit 4 means the task is now `blocked`: stop and report to the user what you tried. Only the user unblocks it.
5. **Finish.** When every executable criterion passes, run `gdk check` and `gdk verify`. Set `status: review` in the task file, fill in the Handoff section, and commit if the user wants that.
6. **Hand over.** Do not review your own work. Suggest `/gui-dev-kit:review <id>`, which gives the review to a separate agent.

Stay inside the task's scope; report unrelated problems instead of fixing them in passing.
