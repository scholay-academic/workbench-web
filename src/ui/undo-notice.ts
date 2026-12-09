/**
 * A notice of a change the engine can take back (the plugin's one undo-notice.ts, for every page that takes back a
 * change): its Undo hands the change's tokens to `library.undo`, the last one first.
 */
import type { PageContext } from "../shell/context.ts";

export function undoNotice(ctx: PageContext, message: string, tokens: string[]) {
  ctx.notice(message, {
    timeout: 10_000,
    action: {
      text: ctx.t("Undo"),
      run: () =>
        void (async () => {
          try {
            for (const token of [...tokens].reverse()) await ctx.call("library.undo", { token });
          } catch (e) {
            ctx.notice(ctx.tError(e), { error: true });
          }
        })(),
    },
  });
}
