import { execa } from "execa";
import chalk from "chalk";
import { stat, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { getWorktrees, findWorktreeByBranch, findWorktreeByPath, WorktreeInfo } from "../utils/git.js";
import { selectWorktree, confirm } from "../utils/tui.js";
import { withSpinner } from "../utils/spinner.js";

export async function removeWorktreeHandler(
    pathOrBranch: string = "",
    options: { force?: boolean }
) {
    try {
        await execa("git", ["rev-parse", "--is-inside-work-tree"]);

        let targetWorktree: WorktreeInfo | null = null;

        // Improvement #4: Interactive TUI for missing arguments
        if (!pathOrBranch) {
            const selected = await selectWorktree({
                message: "Select a worktree to remove",
                excludeMain: true,  // Don't allow removing main worktree
            });

            if (!selected || Array.isArray(selected)) {
                console.log(chalk.yellow("No worktree selected."));
                process.exit(0);
            }

            targetWorktree = selected;
        } else {
            // Try to find by path first
            try {
                const stats = await stat(pathOrBranch);
                if (stats.isDirectory()) {
                    targetWorktree = await findWorktreeByPath(pathOrBranch);
                }
            } catch {
                // Not a valid path, try as branch name
            }

            // If not found by path, try by branch name
            if (!targetWorktree) {
                targetWorktree = await findWorktreeByBranch(pathOrBranch);
            }

            if (!targetWorktree) {
                console.error(chalk.red(`Could not find a worktree for "${pathOrBranch}".`));
                console.error(chalk.yellow("Use 'wt list' to see existing worktrees, or run 'wt remove' without arguments to select interactively."));
                process.exit(1);
            }
        }

        const targetPath = targetWorktree.path;

        // Prevent removing main worktree
        if (targetWorktree.isMain) {
            console.error(chalk.red("Cannot remove the main worktree."));
            process.exit(1);
        }

        // Show what will be removed
        console.log(chalk.blue(`Worktree to remove:`));
        if (targetWorktree.branch) {
            console.log(chalk.cyan(`  Branch: ${targetWorktree.branch}`));
        }
        console.log(chalk.cyan(`  Path: ${targetPath}`));

        // Warn about locked worktrees
        if (targetWorktree.locked) {
            console.log(chalk.yellow(`  Warning: This worktree is locked${targetWorktree.lockReason ? `: ${targetWorktree.lockReason}` : ''}`));
            if (!options.force) {
                console.error(chalk.red("Use --force to remove a locked worktree."));
                process.exit(1);
            }
        }

        // Confirm removal (skip in non-interactive mode or with force flag)
        const isNonInteractive = !process.stdin.isTTY;
        if (!options.force && !isNonInteractive) {
            const confirmed = await confirm("Are you sure you want to remove this worktree?", false);
            if (!confirmed) {
                console.log(chalk.yellow("Removal cancelled."));
                process.exit(0);
            }
        }

        // Remove the worktree
        let gitRemoved = false;
        try {
            await withSpinner(
                `Removing worktree: ${targetPath}`,
                async () => {
                    await execa("git", ["worktree", "remove", ...(options.force ? ["--force"] : []), targetPath]);
                },
                "Git worktree metadata removed."
            );
            gitRemoved = true;
        } catch (removeError: any) {
            if (removeError.stderr?.includes("modified or untracked files") && !options.force) {
                console.log(chalk.yellow("Worktree contains modified or untracked files."));
                const forceRemove = await confirm("Do you want to force remove this worktree (this may lose changes)?", false);
                if (forceRemove) {
                    await withSpinner(
                        `Force removing worktree: ${targetPath}`,
                        async () => {
                            await execa("git", ["worktree", "remove", "--force", targetPath]);
                        },
                        "Git worktree metadata force removed."
                    );
                    gitRemoved = true;
                } else {
                    console.log(chalk.yellow("Removal cancelled."));
                    process.exit(0);
                }
            } else {
                // For other errors, log but don't fail yet
                console.log(chalk.yellow(`Git worktree remove encountered an issue: ${removeError.message || removeError.stderr || removeError}`));
                console.log(chalk.yellow("Falling back to manual directory cleanup..."));
            }
        }

        // Always attempt to clean up the physical directory if it still exists
        try {
            await stat(targetPath);
            await withSpinner(
                `Cleaning up directory: ${targetPath}`,
                async () => {
                    await rm(targetPath, { recursive: true, force: true });
                },
                `Deleted folder ${targetPath}`
            );
        } catch {
            // Directory doesn't exist, which is fine
            if (gitRemoved) {
                console.log(chalk.gray(`Directory ${targetPath} already removed by git.`));
            }
        }

        console.log(chalk.green("Worktree removed successfully!"));
    } catch (error) {
        if (error instanceof Error) {
            console.error(chalk.red("Failed to remove worktree:"), error.message);
        } else {
            console.error(chalk.red("Failed to remove worktree:"), error);
        }
        process.exit(1);
    }
}
