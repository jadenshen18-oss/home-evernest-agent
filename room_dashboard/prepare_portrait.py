"""Find the face in a portrait photo once and save a warp mesh for the talking avatar.

Usage:
    python room_dashboard/prepare_portrait.py [photo.jpg]   (default: room_dashboard/portrait.jpg)

Runs MediaPipe Face Landmarker locally (models/face_landmarker.task), then writes
room_dashboard/portrait.json next to the photo: the 478 face points, a ring of
fixed points around the face, and a triangle mesh joining them. The dashboard
animates the photo by moving those points. Prints OK or ERROR; exit 0 or 1.
"""
import json
import os
import shutil
import sys
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
import cv2  # noqa: E402
import mediapipe as mp  # noqa: E402

APP_DIR = Path(__file__).resolve().parent
MODEL = APP_DIR.parent / "models" / "face_landmarker.task"

# MediaPipe face-mesh face outline, in order around the face.
FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400,
             377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else APP_DIR / "portrait.jpg"
    if not src.exists():
        print(f"ERROR photo not found: {src}")
        return 1
    if not MODEL.exists():
        print(f"ERROR face model not found: {MODEL}")
        return 1
    photo = APP_DIR / "portrait.jpg"
    if src.resolve() != photo.resolve():
        shutil.copyfile(src, photo)

    img = cv2.imread(str(photo))
    h, w = img.shape[:2]
    opts = mp.tasks.vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(MODEL)), num_faces=1)
    with mp.tasks.vision.FaceLandmarker.create_from_options(opts) as lm:
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
    if not res.face_landmarks:
        print("ERROR no face found in the photo")
        return 1
    face = [(p.x * w, p.y * h) for p in res.face_landmarks[0]]

    # Fixed points: two rings around the face (so the warp fades out) and the image border.
    cx = sum(face[i][0] for i in FACE_OVAL) / len(FACE_OVAL)
    cy = sum(face[i][1] for i in FACE_OVAL) / len(FACE_OVAL)
    clamp = lambda x, y: (min(max(x, 0.0), w - 1.0), min(max(y, 0.0), h - 1.0))
    fixed = []
    for scale in (1.22, 1.6):
        for i in FACE_OVAL[::2] if scale > 1.3 else FACE_OVAL:
            x, y = face[i]
            fixed.append(clamp(cx + (x - cx) * scale, cy + (y - cy) * scale))
    for fx in (0, 0.25, 0.5, 0.75, 1):
        fixed += [clamp(fx * w, 0), clamp(fx * w, h)]
    for fy in (0.25, 0.5, 0.75):
        fixed += [clamp(0, fy * h), clamp(w, fy * h)]
    seen, anchors = set(), []
    for p in fixed:
        key = (round(p[0], 1), round(p[1], 1))
        if key not in seen:
            seen.add(key)
            anchors.append(p)
    points = face + anchors

    # Delaunay triangles over all points (OpenCV), mapped back to point indices.
    sub = cv2.Subdiv2D((-1, -1, w + 2, h + 2))
    index = {}
    for i, (x, y) in enumerate(points):
        sub.insert((float(x), float(y)))
        index[(round(x, 2), round(y, 2))] = i
    nearest = lambda x, y: min(range(len(points)), key=lambda i: (points[i][0] - x) ** 2 + (points[i][1] - y) ** 2)
    tris = []
    for t in sub.getTriangleList():
        idx = []
        for x, y in ((t[0], t[1]), (t[2], t[3]), (t[4], t[5])):
            if not (-0.5 <= x <= w + 0.5 and -0.5 <= y <= h + 0.5):
                break
            idx.append(index.get((round(x, 2), round(y, 2))) or nearest(x, y))
        if len(idx) == 3 and len(set(idx)) == 3:
            tris.append(idx)

    # Crop the photo to a portrait frame around the face (240:280, like the panel).
    face_h = abs(face[152][1] - face[10][1])
    ch = min(h, face_h * 2.3)
    cw = min(w, ch * 240 / 280)
    ch = cw * 280 / 240
    x0 = min(max(cx - cw / 2, 0), w - cw)
    y0 = min(max(face[10][1] - face_h * 0.45, 0), h - ch)

    out = {
        "image": "portrait.jpg", "width": w, "height": h, "faceCount": len(face),
        "points": [[round(x, 2), round(y, 2)] for x, y in points],
        "triangles": tris,
        "crop": [round(x0, 1), round(y0, 1), round(cw, 1), round(ch, 1)],
    }
    (APP_DIR / "portrait.json").write_text(json.dumps(out))
    print(f"OK {photo.name}: {w}x{h}, face {round(face_h)} px tall, {len(points)} points, "
          f"{len(tris)} triangles -> portrait.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
