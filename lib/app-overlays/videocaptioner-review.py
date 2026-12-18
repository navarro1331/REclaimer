"""Reclaimer's local subtitle-review adapter for the pinned VideoCaptioner harness."""

from difflib import SequenceMatcher
from pathlib import Path
import html
import re
import shutil
import subprocess
import tempfile
import unicodedata


_MAX_TEXT = 1024 * 1024
_MAX_TOKENS = 12000
_TIMESTAMP = re.compile(r"^(?:\d{1,2}:){0,2}\d{1,2}(?:[.,]\d{1,3})?$")
_TAG = re.compile(r"<[^>\n]*>|\{[^}\n]*\}")


def _text(path):
    with Path(path).open("rb") as stream:
        data = stream.read(_MAX_TEXT + 1)
    if len(data) > _MAX_TEXT:
        raise ValueError("Subtitle review input exceeds the text limit")
    return data.decode("utf-8-sig")


def _captions(path):
    suffix = Path(path).suffix.lower()
    source = _text(path)
    if suffix == ".ass":
        captions = []
        for line in source.splitlines():
            if line.lower().startswith("dialogue:"):
                fields = line.split(":", 1)[1].split(",", 9)
                if len(fields) == 10:
                    captions.append(fields[9].replace(r"\N", " ").replace(r"\n", " "))
        return " ".join(captions)
    if suffix not in (".srt", ".vtt"):
        raise ValueError("Subtitle review accepts SRT, VTT, and ASS")
    sections = re.split(r"\n\s*\n", source.replace("\r\n", "\n"))
    captions = []
    for section in sections:
        lines = section.splitlines()
        for index, line in enumerate(lines):
            if "-->" in line:
                captions.extend(lines[index + 1:])
                break
    return " ".join(captions)


def _tokens(value):
    clean = unicodedata.normalize("NFKC", html.unescape(_TAG.sub(" ", value))).casefold()
    tokens = re.findall(r"[^\W_]+", clean, re.UNICODE)
    if len(tokens) > _MAX_TOKENS:
        raise ValueError("Subtitle review input exceeds the token limit")
    return tokens


def build_review_report(subtitle_path, *, script_path=None, max_diff_ratio=0.12):
    if not 0 <= max_diff_ratio <= 1:
        raise ValueError("The maximum difference ratio must be between 0 and 1")
    captions = _tokens(_captions(subtitle_path))
    report = {"subtitle_tokens": len(captions), "max_diff_ratio": max_diff_ratio}
    if script_path is None:
        return {**report, "status": "uncompared", "diff_ratio": None}
    reference = _tokens(_text(script_path))
    if not reference:
        raise ValueError("The reference script contains no comparable text")
    difference = 1 - SequenceMatcher(a=reference, b=captions, autojunk=False).ratio()
    return {**report, "reference_tokens": len(reference), "diff_ratio": difference,
            "status": "pass" if difference <= max_diff_ratio else "fail"}


def ensure_subtitle_consistency(subtitle_path, script_path, *, max_diff_ratio=0.12):
    report = build_review_report(subtitle_path, script_path=script_path, max_diff_ratio=max_diff_ratio)
    if report["status"] != "pass":
        raise RuntimeError("Subtitle/script review failed (difference {:.3f}, limit {:.3f})".format(
            report["diff_ratio"], max_diff_ratio))
    return report


def render_preview_frame(video_path, subtitle_path, *, at, output_path):
    binary = shutil.which("ffmpeg")
    if binary is None:
        raise RuntimeError("FFmpeg with libass is required for preview rendering")
    if not _TIMESTAMP.fullmatch(at):
        raise ValueError("Use a numeric or HH:MM:SS preview timestamp")
    source = Path(video_path).resolve(strict=True)
    subtitles = Path(subtitle_path).resolve(strict=True)
    target = Path(output_path).resolve()
    if subtitles.suffix.lower() not in (".srt", ".ass", ".vtt") or target.suffix.lower() not in (".png", ".jpg", ".jpeg"):
        raise ValueError("Use an SRT, VTT, or ASS subtitle and a PNG or JPEG preview output")
    with tempfile.TemporaryDirectory(prefix="reclaimer-caption-preview-") as directory:
        name = "subtitles" + subtitles.suffix.lower()
        _text(subtitles)
        shutil.copyfile(subtitles, Path(directory) / name)
        result = subprocess.run(
            [binary, "-nostdin", "-v", "error", "-ss", at.replace(",", "."), "-i", str(source),
             "-vf", "subtitles=" + name, "-frames:v", "1", "-n", str(target)],
            cwd=directory, capture_output=True, text=True, timeout=60, check=False, shell=False,
        )
        if result.returncode:
            raise RuntimeError("Subtitle preview failed: " + result.stderr[-2000:])
    return str(target)


def review_subtitles(subtitle_path, *, script_path=None, max_diff_ratio=0.12,
                     preview_video=None, preview_at=None, preview_output=None):
    report = build_review_report(subtitle_path, script_path=script_path, max_diff_ratio=max_diff_ratio)
    if preview_output:
        if not (preview_video and preview_at):
            raise ValueError("Preview output requires a video and timestamp")
        report["preview_path"] = render_preview_frame(
            preview_video, subtitle_path, at=preview_at, output_path=preview_output)
    return report
