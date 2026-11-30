"""Pack a generated Dataset directory with fixed ZIP entry metadata."""

import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


parser = argparse.ArgumentParser()
parser.add_argument("package", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()

if args.output.resolve().is_relative_to(args.package.resolve()):
    parser.error("Escolha um ZIP fora do diretório do pacote.")
files = sorted(args.package.iterdir())
if not files or any(not path.is_file() or path.is_symlink() for path in files):
    parser.error("O pacote deve conter apenas os arquivos gerados.")
with ZipFile(args.output, "x") as archive:
    for path in files:
        entry = ZipInfo(path.name, date_time=(1980, 1, 1, 0, 0, 0))
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
