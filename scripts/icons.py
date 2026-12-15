"""Render the five-bar AudioFlow mark at Chrome's four icon sizes. No dependencies."""
from pathlib import Path
import struct
import zlib


def chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))


def sample(x, y):
    if max(0, abs(x) - 35) ** 2 + max(0, abs(y) - 35) ** 2 > 29 ** 2:
        return (0, 0, 0, 0)
    for i, height in enumerate((10, 25, 39, 21, 8)):
        if (x - 18 * (i - 2)) ** 2 + max(0, abs(y) - height + 6) ** 2 <= 36:
            return (255, 235, 185, 255) if i == 2 else (255, 255, 255, 255)
    return (239, 79, 35, 255)


def raster(size):
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            points = [sample((x + (sx + .5) / 4) * 128 / size - 64,
                             (y + (sy + .5) / 4) * 128 / size - 64)
                      for sx in range(4) for sy in range(4)]
            solid = [point for point in points if point[3]]
            rows.extend(round(sum(p[i] for p in solid) / max(1, len(solid))) for i in range(3))
            rows.append(round(255 * len(solid) / 16))
    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


if __name__ == "__main__":
    directory = Path(__file__).resolve().parents[1] / "extension" / "icons"
    for dimension in (16, 32, 48, 128):
        (directory / f"{dimension}.png").write_bytes(raster(dimension))
