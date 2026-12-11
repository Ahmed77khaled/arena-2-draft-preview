import hashlib
import sys
import tarfile
from pathlib import Path, PurePosixPath

archive, target = map(Path, sys.argv[1:3])
expected_hash = sys.argv[3]
expected_files = int(sys.argv[4])
with archive.open("rb") as stream:
    if hashlib.file_digest(stream, "sha256").hexdigest() != expected_hash:
        raise SystemExit("Prior Pages tar SHA-256 mismatch")
target.mkdir()
with tarfile.open(archive, "r:") as tar:
    regular = set()
    for member in tar.getmembers():
        name = PurePosixPath(member.name)
        if name.is_absolute() or ".." in name.parts or "\\" in member.name or ":" in member.name:
            raise SystemExit("Unsafe Pages tar path: " + member.name)
        if not (member.isdir() or member.isfile()):
            raise SystemExit("Unexpected archive member: " + member.name)
        if member.isfile():
            if name in regular:
                raise SystemExit("Duplicate file: " + member.name)
            regular.add(name)
    if len(regular) != expected_files:
        raise SystemExit(f"Expected {expected_files} prior files, found {len(regular)}")
    tar.extractall(target, filter="data")
print(f"Verified and extracted {len(regular)} prior Pages files")
