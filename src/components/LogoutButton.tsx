"use client";

import { signOut } from "@/lib/auth/browser";
import { withBasePath } from "@/lib/base-path";

export function LogoutButton() {
  async function handleLogout() {
    await signOut();
    window.location.href = withBasePath("/");
  }

  return (
    <button
      onClick={handleLogout}
      className="text-sm text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200"
    >
      Sign out
    </button>
  );
}
