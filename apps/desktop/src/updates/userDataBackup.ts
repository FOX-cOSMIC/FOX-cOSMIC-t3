import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

/** The names this file gives its copies. Anything else in that folder is not ours to remove. */
const BACKUP_FOLDER_NAME = /^\d{4}-\d{2}-\d{2}T[\d-]+Z_.+_to_.+$/;

export class UserDataBackupError extends Schema.TaggedError<UserDataBackupError>()(
  "UserDataBackupError",
  {
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Could not copy your data before installing, so the install was cancelled.";
  }
}

export interface BackupUserDataInput {
  readonly baseDir: string;
  readonly fromVersion: string;
  readonly targetVersion: string;
  /** True when T3 did not work before this copy, so an earlier copy can be the only good one. */
  readonly keepEarlier: boolean;
  readonly now: DateTime.Utc;
}

/**
 * Folders under userdata the copy leaves out: downloaded speech models (26 GB on the Mac), fetched
 * again if lost. With them, the copy did not fit on the disk and cancelled the install.
 */
const SKIPPED_FOLDERS: ReadonlyArray<readonly string[]> = [
  ["speech", "models"],
  ["dictation", "models"],
];

/** Copies a folder entry by entry, leaving out the skipped folders below it. */
const copyWithoutSkipped: (
  source: string,
  target: string,
  skipped: ReadonlyArray<readonly string[]>,
) => Effect.Effect<void, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> =
  Effect.fn("desktop.updates.copyWithoutSkipped")(function* (source, target, skipped) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fileSystem.makeDirectory(target, { recursive: true });
    for (const name of yield* fileSystem.readDirectory(source)) {
      const below = skipped.filter((parts) => parts[0] === name);
      if (below.some((parts) => parts.length === 1)) continue;
      const from = path.join(source, name);
      const to = path.join(target, name);
      // A link is copied as a link, as the whole-folder copy did; only a real folder is entered.
      const isLink = Option.isSome(yield* fileSystem.readLink(from).pipe(Effect.option));
      if (below.length > 0 && !isLink && (yield* fileSystem.stat(from)).type === "Directory") {
        yield* copyWithoutSkipped(
          from,
          to,
          below.map((parts) => parts.slice(1)),
        );
      } else {
        yield* fileSystem.copy(from, to, { preserveTimestamps: true });
      }
    }
  });

// Versions become part of a folder name, so anything but plain name characters becomes "-".
const folderPart = (version: string) => version.replace(/[^A-Za-z0-9._-]/g, "-");

/**
 * Copies <baseDir>/userdata, without the speech models, into a new dated folder and returns it; none
 * when there is no data yet. Earlier copies go once it is complete, and a copy that fails removes itself.
 * The caller stops the backends first, so the database is closed and the copy is consistent.
 */
export const backupUserData = Effect.fn("desktop.updates.backupUserData")(
  function* (input: BackupUserDataInput) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const source = path.join(input.baseDir, "userdata");
    if (!(yield* fileSystem.exists(source))) return Option.none<string>();

    const backupsDir = path.join(input.baseDir, "pre-update-backups");
    const stamp = DateTime.formatIso(input.now).replace(/[:.]/g, "-");
    const folderName = `${stamp}_${folderPart(input.fromVersion)}_to_${folderPart(input.targetVersion)}`;
    const folder = path.join(backupsDir, folderName);
    yield* fileSystem.makeDirectory(folder, { recursive: true });
    const removeCopy = (name: string) =>
      fileSystem
        .remove(path.join(backupsDir, name), { recursive: true, force: true })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("could not remove a data copy", { name, cause }),
          ),
        );
    yield* copyWithoutSkipped(source, path.join(folder, "userdata"), SKIPPED_FOLDERS).pipe(
      Effect.onError(() => removeCopy(folderName)),
    );

    // A failed cleanup keeps the new copy and does not cancel the install.
    const names = yield* fileSystem.readDirectory(backupsDir).pipe(Effect.orElseSucceed(() => []));
    const earlier = names
      .filter((name) => name !== folderName && BACKUP_FOLDER_NAME.test(name))
      .toSorted();
    // Names start with the time. At most three copies, so they cannot fill the disk when T3 never works.
    const stale = input.keepEarlier ? earlier.slice(0, -2) : earlier;
    yield* Effect.forEach(stale, removeCopy, { discard: true });

    return Option.some(folder);
  },
  Effect.mapError((cause) => new UserDataBackupError({ cause })),
);

export class UserDataBackup extends Context.Service<
  UserDataBackup,
  {
    /** Copies the data before an install to `targetVersion`. A failed copy cancels that install. */
    readonly backupBeforeInstall: (
      input: Pick<BackupUserDataInput, "targetVersion" | "keepEarlier">,
    ) => Effect.Effect<Option.Option<string>, UserDataBackupError>;
  }
>()("@t3tools/desktop/updates/userDataBackup") {}

export const layer = Layer.effect(
  UserDataBackup,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return UserDataBackup.of({
      backupBeforeInstall: Effect.fn("desktop.updates.backupBeforeInstall")(function* (input) {
        const now = yield* DateTime.now;
        return yield* backupUserData({
          baseDir: environment.baseDir,
          fromVersion: environment.appVersion,
          targetVersion: input.targetVersion,
          keepEarlier: input.keepEarlier,
          now,
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        );
      }),
    });
  }),
);
