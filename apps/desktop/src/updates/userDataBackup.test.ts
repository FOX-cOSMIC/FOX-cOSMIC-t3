import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as UserDataBackup from "./userDataBackup.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

describe("backupUserData", () => {
  it.effect("copies userdata into a folder named for the time and the two versions", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-backup-" });
      yield* fileSystem.makeDirectory(path.join(baseDir, "userdata", "logs"), { recursive: true });
      yield* fileSystem.writeFileString(path.join(baseDir, "userdata", "state.sqlite"), "database");

      const folder = Option.getOrThrow(
        yield* UserDataBackup.backupUserData({
          baseDir,
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          keepEarlier: false,
          now: at("2026-10-30T20:00:00.000Z"),
        }),
      );

      assert.equal(path.basename(folder), "2026-10-30T20-00-00-000Z_1.2.3_to_1.2.4");
      assert.equal(
        yield* fileSystem.readFileString(path.join(folder, "userdata", "state.sqlite")),
        "database",
      );
      assert.isTrue(yield* fileSystem.exists(path.join(folder, "userdata", "logs")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves out the downloaded speech models and keeps their neighbours", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-backup-" });
      const write = (relative: string) =>
        Effect.gen(function* () {
          const file = path.join(baseDir, "userdata", relative);
          yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
          yield* fileSystem.writeFileString(file, relative);
        });
      yield* write("state.sqlite");
      yield* write("speech/models/big.gguf");
      yield* write("speech/runtime/lib.dylib");
      yield* write("dictation/models/small.onnx");
      yield* write("dictation/runtime/bin");
      yield* write("logs/models/kept.log");

      const folder = Option.getOrThrow(
        yield* UserDataBackup.backupUserData({
          baseDir,
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          keepEarlier: false,
          now: at("2026-10-30T20:00:00.000Z"),
        }),
      );
      const copied = (relative: string) =>
        fileSystem.exists(path.join(folder, "userdata", relative));

      assert.isTrue(yield* copied("state.sqlite"));
      assert.isTrue(yield* copied("speech/runtime/lib.dylib"));
      assert.isTrue(yield* copied("dictation/runtime/bin"));
      assert.isTrue(yield* copied("logs/models/kept.log"));
      assert.isFalse(yield* copied("speech/models"));
      assert.isFalse(yield* copied("dictation/models"));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("copies a linked speech folder as a link", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-backup-" });
      const elsewhere = path.join(baseDir, "elsewhere");
      yield* fileSystem.makeDirectory(path.join(elsewhere, "models"), { recursive: true });
      yield* fileSystem.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
      yield* fileSystem.symlink(elsewhere, path.join(baseDir, "userdata", "speech"));

      const folder = Option.getOrThrow(
        yield* UserDataBackup.backupUserData({
          baseDir,
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          keepEarlier: false,
          now: at("2026-10-30T20:00:00.000Z"),
        }),
      );

      assert.equal(yield* fileSystem.readLink(path.join(folder, "userdata", "speech")), elsewhere);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps only the copy it just made, and leaves other folders alone", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-backup-" });
      const backupsDir = path.join(baseDir, "pre-update-backups");
      yield* fileSystem.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
      yield* fileSystem.makeDirectory(path.join(backupsDir, "kept-by-hand"), { recursive: true });

      // The last one is dated before the others, as after a clock change: the newest copy still stays.
      for (const day of ["02", "03", "01"]) {
        yield* UserDataBackup.backupUserData({
          baseDir,
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          keepEarlier: false,
          now: at(`2026-10-${day}T20:00:00.000Z`),
        });
      }

      assert.deepEqual((yield* fileSystem.readDirectory(backupsDir)).toSorted(), [
        "2026-10-01T20-00-00-000Z_1.2.3_to_1.2.4",
        "kept-by-hand",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the earlier copies when the data to copy may be broken", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-backup-" });
      yield* fileSystem.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
      const kept = Effect.fnUntraced(function* (day: string, keepEarlier: boolean) {
        yield* UserDataBackup.backupUserData({
          baseDir,
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          keepEarlier,
          now: at(`2026-10-${day}T20:00:00.000Z`),
        });
        const names = yield* fileSystem.readDirectory(path.join(baseDir, "pre-update-backups"));
        return names.map((name) => name.slice(8, 10)).toSorted();
      });

      assert.deepEqual(yield* kept("01", false), ["01"]);
      assert.deepEqual(yield* kept("02", true), ["01", "02"]);
      assert.deepEqual(yield* kept("03", true), ["01", "02", "03"]);
      // At most three, so copies cannot fill the disk when T3 never works.
      assert.deepEqual(yield* kept("04", true), ["02", "03", "04"]);
      assert.deepEqual(yield* kept("05", false), ["05"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("removes a copy that failed halfway and keeps the one before it", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-backup-" });
      const userdata = path.join(baseDir, "userdata");
      yield* fileSystem.makeDirectory(userdata, { recursive: true });
      yield* fileSystem.writeFileString(path.join(userdata, "a-readable"), "data");
      const backup = (day: string) =>
        UserDataBackup.backupUserData({
          baseDir,
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          keepEarlier: false,
          now: at(`2026-10-${day}T20:00:00.000Z`),
        });

      yield* backup("01");
      // Sorts after "a-readable", so the copy has begun when it reaches a file it cannot read.
      yield* fileSystem.writeFileString(path.join(userdata, "b-unreadable"), "data");
      yield* fileSystem.chmod(path.join(userdata, "b-unreadable"), 0);
      const failure = yield* backup("02").pipe(Effect.flip);

      assert.equal(failure._tag, "UserDataBackupError");
      assert.deepEqual(yield* fileSystem.readDirectory(path.join(baseDir, "pre-update-backups")), [
        "2026-10-01T20-00-00-000Z_1.2.3_to_1.2.4",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does nothing when there is no userdata yet", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-backup-" });

      const folder = yield* UserDataBackup.backupUserData({
        baseDir,
        fromVersion: "1.2.3",
        targetVersion: "1.2.4",
        keepEarlier: false,
        now: at("2026-10-30T20:00:00.000Z"),
      });

      assert.isTrue(Option.isNone(folder));
      assert.isFalse(yield* fileSystem.exists(path.join(baseDir, "pre-update-backups")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fails with a backup error when the copy cannot be written", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-backup-" });
      yield* fileSystem.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
      // A file where the backups folder should be: the copy cannot be made.
      yield* fileSystem.writeFileString(path.join(baseDir, "pre-update-backups"), "not a folder");

      const failure = yield* UserDataBackup.backupUserData({
        baseDir,
        fromVersion: "1.2.3",
        targetVersion: "1.2.4",
        keepEarlier: false,
        now: at("2026-10-30T20:00:00.000Z"),
      }).pipe(Effect.flip);

      assert.equal(failure._tag, "UserDataBackupError");
      assert.equal(
        failure.message,
        "Could not copy your data before installing, so the install was cancelled.",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
