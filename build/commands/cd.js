import { execa } from "execa";
import chalk from "chalk";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { findWorktreeByBranch, findWorktreeByPath } from "../utils/git.js";
import { selectWorktree } from "../utils/tui.js";
export async function cdWorktreeHandler(pathOrBranch = "") {
    try {
        await execa("git", ["rev-parse", "--is-inside-work-tree"]);
        let targetWorktree = null;
        if (!pathOrBranch) {
            const selected = await selectWorktree({
                message: "Select a worktree to cd into",
                excludeMain: false,
            });
            if (!selected || Array.isArray(selected)) {
                process.stderr.write(chalk.yellow("No worktree selected.") + "\n");
                process.exit(0);
            }
            targetWorktree = selected;
        }
        else {
            // Try to find by path first
            try {
                const stats = await stat(pathOrBranch);
                if (stats.isDirectory()) {
                    targetWorktree = await findWorktreeByPath(pathOrBranch);
                    if (!targetWorktree) {
                        try {
                            await stat(resolve(pathOrBranch, ".git"));
                            targetWorktree = {
                                path: resolve(pathOrBranch),
                                head: '',
                                branch: null,
                                detached: false,
                                locked: false,
                                prunable: false,
                                isMain: false,
                                bare: false,
                            };
                        }
                        catch {
                            process.stderr.write(chalk.red(`The path "${pathOrBranch}" exists but is not a git worktree.`) + "\n");
                            process.exit(1);
                        }
                    }
                }
                else {
                    process.stderr.write(chalk.red(`The path "${pathOrBranch}" is not a directory.`) + "\n");
                    process.exit(1);
                }
            }
            catch {
                // Not a valid path, try as branch name
            }
            if (!targetWorktree) {
                targetWorktree = await findWorktreeByBranch(pathOrBranch);
                if (!targetWorktree) {
                    process.stderr.write(chalk.red(`Could not find a worktree for branch "${pathOrBranch}".`) + "\n");
                    process.stderr.write(chalk.yellow("Use 'wt list' to see existing worktrees, or run 'wt cd' without arguments to select interactively.") + "\n");
                    process.exit(1);
                }
            }
        }
        const targetPath = targetWorktree.path;
        try {
            await stat(targetPath);
        }
        catch {
            process.stderr.write(chalk.red(`The worktree path "${targetPath}" no longer exists.`) + "\n");
            process.stderr.write(chalk.yellow("The worktree may have been removed. Run 'git worktree prune' to clean up.") + "\n");
            process.exit(1);
        }
        // Spawn a subshell in the target directory so cd works without shell config
        const shell = process.env.SHELL || "/bin/sh";
        process.stderr.write(chalk.green(`Entering ${targetPath}`) + "\n");
        process.stderr.write(chalk.dim(`(exit or ctrl+d to return)`) + "\n");
        const result = await execa(shell, [], {
            cwd: targetPath,
            stdio: "inherit",
            reject: false,
        });
        if (result.exitCode !== 0) {
            process.exit(result.exitCode);
        }
    }
    catch (error) {
        if (error instanceof Error) {
            process.stderr.write(chalk.red("Failed to resolve worktree: ") + error.message + "\n");
        }
        else {
            process.stderr.write(chalk.red("Failed to resolve worktree: ") + String(error) + "\n");
        }
        process.exit(1);
    }
}
