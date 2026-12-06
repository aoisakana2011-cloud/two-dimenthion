"""Bake Japanese UI button labels into portable PNG button artwork."""
from html import escape, unescape
from pathlib import Path
import shutil
import shutil
import re
import sys

from PIL import Image, ImageDraw, ImageFont

ui_root = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent
asset_root = ui_root / "assets" / "button-art"
if asset_root.exists():
    shutil.rmtree(asset_root)
if asset_root.exists():
    shutil.rmtree(asset_root)
asset_root.mkdir(parents=True, exist_ok=True)
font_candidates = [
    Path(r"C:\Windows\Fonts\YuGothM.ttc"), Path(r"C:\Windows\Fonts\meiryo.ttc"),
    Path("/System/Library/Fonts/ヒラギノ角ゴシック W4.ttc"),
    Path("/System/Library/Fonts/Hiragino Sans.ttc"),
    Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
]
font_path = next((item for item in font_candidates if item.is_file()), None)
if font_path is None:
    raise RuntimeError("Japanese font not found; install Yu Gothic, Meiryo, or Noto Sans CJK")

SIZE_BY_CLASS = {
    "title-start": (800, 112), "title-load": (800, 96),
    "title-system": (248, 80), "title-about": (248, 80), "title-quit": (248, 80),
    "pause-action": (786, 124), "nav-button": (208, 80), "page-button": (156, 68),
    "slot-commit": (456, 96), "slot-copy": (216, 80), "slot-move": (216, 80),
    "slot-lock": (456, 80), "slot-delete": (456, 80),
    "back": (360, 84), "home": (360, 84), "option-button": (440, 80), "reset": (456, 84),
}
DYNAMIC_LABELS = [
    "\u30c7\u30fc\u30bf\u6d88\u53bb", "\u3082\u3046\u4e00\u5ea6\u62bc\u3057\u3066\u6d88\u53bb",
    "\u30ed\u30c3\u30af", "\u30ed\u30c3\u30af\u89e3\u9664",
    "Press Again to Delete", "Lock", "Unlock",
]

def image_key(text):
    value = 2166136261
    for byte in text.encode("utf-8"):
        value = ((value ^ byte) * 16777619) & 0xFFFFFFFF
    return f"{value:08x}"

def size_for(classes):
    return next((SIZE_BY_CLASS[name] for name in classes.split() if name in SIZE_BY_CLASS), (456, 88))

def correct_label(screen, classes, attrs, current):
    def attr(name):
        match = re.search(rf"\b{re.escape(name)}\s*=\s*([\"'])(.*?)\1", attrs, re.I | re.S)
        return match.group(2) if match else ""
    action, target = attr("data-action"), attr("data-target")
    if screen == "title":
        return {
            "title-start":"\u7269\u8a9e\u3092\u8aad\u3080", "title-load":"\u3057\u304a\u308a\u304b\u3089\u8aad\u3080",
            "title-system":"\u8aad\u66f8\u8a2d\u5b9a", "title-about":"\u3042\u3089\u3059\u3058", "title-quit":"\u7d42\u4e86",
        }.get(next((name for name in classes.split() if name.startswith("title-")), ""), current)
    if screen in {"save", "load"}:
        labels = {
            "save":"\u4fdd\u5b58", "load":"\u8aad\u8fbc", "slot-copy":"\u7a7a\u304d\u67a0\u3078\u8907\u88fd",
            "slot-move":"\u7a7a\u304d\u67a0\u3078\u79fb\u52d5", "slot-lock":"\u4fdd\u8b77 \uff0f \u89e3\u9664",
            "slot-delete":"\u3057\u304a\u308a\u3092\u524a\u9664", "back":"\u623b\u308b",
        }
        if action in labels: return labels[action]
        if action == "open-screen" and target == "system": return "\u8aad\u66f8\u8a2d\u5b9a"
        if action == "open-screen" and target == "title": return "\u30bf\u30a4\u30c8\u30eb\u3078"
        if action == "slot-commit": return "\u3053\u3053\u306b\u4fdd\u5b58\u3059\u308b" if screen == "save" else "\u3053\u3053\u304b\u3089\u8aad\u3080"
    if screen == "pause":
        labels = {
            "resume":"\u7269\u8a9e\u3078\u623b\u308b", "save":"\u3057\u304a\u308a\u3092\u6b8b\u3059", "load":"\u3057\u304a\u308a\u3092\u958b\u304f",
            "auto":"\u81ea\u52d5\u3067\u8aad\u307f\u9032\u3081\u308b", "skip":"\u8aad\u3093\u3060\u5834\u9762\u3092\u9001\u308b",
            "open-screen:log":"\u4f1a\u8a71\u3092\u8aad\u307f\u8fd4\u3059", "open-screen:system":"\u8aad\u66f8\u8a2d\u5b9a",
            "open-screen:about":"\u3042\u3089\u3059\u3058", "open-screen:title":"\u30bf\u30a4\u30c8\u30eb\u3078",
        }
        return labels.get(f"{action}:{target}" if action == "open-screen" else action, current)
    if action == "back": return "\u623b\u308b"
    if action == "resume": return "\u7269\u8a9e\u3078\u623b\u308b"
    if action == "open-screen" and target == "title": return "\u30bf\u30a4\u30c8\u30eb\u3078"
    if screen == "system":
        value = attr("data-value")
        return {
            "ui.fontFamily:default":"\u6a19\u6e96", "ui.fontFamily:gothic":"\u30b4\u30b7\u30c3\u30af", "ui.fontFamily:mincho":"\u660e\u671d",
            "ui.skipUnseen:true":"\u8aad\u3093\u3060\u6587\u7ae0\u3060\u3051", "ui.skipUnseen:false":"\u3059\u3079\u3066\u306e\u6587\u7ae0",
            "ui.fullscreen:false":"\u30a6\u30a3\u30f3\u30c9\u30a6", "ui.fullscreen:true":"\u5168\u753b\u9762",
        }.get(f"{target}:{value}", "\u6a19\u6e96\u306b\u623b\u3059" if action == "reset-settings" else current)
    return current

def paint_button(text, size, active=False, primary=False):
    width, height = size
    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    inset, radius = max(2, height // 24), max(6, height // 6)
    if primary:
        fill, edge, ink = ((255,219,199,255),(255,241,215,255),(56,27,43,255)) if active else ((244,170,188,255),(255,214,165,255),(56,27,43,255))
    else:
        fill, edge, ink = ((120,61,88,255),(255,214,165,255),(255,246,223,255)) if active else ((80,42,59,255),(153,91,112,255),(255,242,235,255))
    draw.rounded_rectangle((inset,inset,width-inset-1,height-inset-1),radius=radius,fill=fill,outline=edge,width=max(2,height//32))
    draw.line((radius,inset+2,width-radius,inset+2),fill=(255,242,216,78),width=max(1,height//64))
    font_size = max(16, min(56, int(height*0.46), int(width*0.72/max(1,len(text)))))
    font = ImageFont.truetype(str(font_path),size=font_size)
    box = draw.textbbox((0,0),text,font=font)
    x, y = (width-(box[2]-box[0]))/2-box[0], (height-(box[3]-box[1]))/2-box[1]
    draw.text((x+1,y+2),text,font=font,fill=(0,0,0,80))
    draw.text((x,y),text,font=font,fill=ink)
    return image

button_pattern = re.compile(r"(<button\b([^>]*)>)(.*?)(</button\s*>)",re.I|re.S)
for html_path in sorted(ui_root.glob("*.html")):
    source = html_path.read_text(encoding="utf-8")
    counter = [0]
    def replace_button(match):
        attrs, body = match.group(2), match.group(3)
        art_stub = 'class="button-art-label"' in body
        if ("<" in body and not art_stub) or (not body.strip() and not art_stub): return match.group(0)
        aria = re.search(r'\baria-label\s*=\s*"([^"]*)"',attrs,re.I)
        text = unescape(aria.group(1)) if art_stub and aria else " ".join(unescape(body).split())
        class_match = re.search(r'\bclass\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|(.+?)(?=\s+(?:data-|id=|aria-label=|title=|style=)))',attrs,re.I|re.S)
        classes = next((value for value in class_match.groups() if value is not None),"").strip().rstrip('"') if class_match else ""
        text = correct_label(html_path.stem,classes,attrs,text)
        key, size = image_key(text), size_for(classes)
        primary = "primary" in classes.split()
        paint_button(text,size,primary=primary).save(asset_root/f"{key}.png")
        paint_button(text,size,active=True,primary=primary).save(asset_root/f"{key}-active.png")
        # Repair earlier malformed class/title attributes while replacing them.
        attrs = re.sub(r'\s+(?:aria-label|title)\s*=\s*.*?(?=\s+(?:data-|id=|class=|aria-label=|title=|style=)|$)',"",attrs,count=0,flags=re.I|re.S)
        attrs = re.sub(r'\s+class\s*=\s*(?:"[^"]*"|\'[^\']*\'|.*?(?=\s+(?:data-|id=|aria-label=|title=|style=)|$))',"",attrs,count=1,flags=re.I|re.S)
        classes = " ".join(name for name in classes.split() if not re.fullmatch(r"art-[0-9a-f]{8}",name))
        attrs += f' class="{classes} art-{key}"'
        if not re.search(r'\bid\s*=',attrs,re.I):
            counter[0]+=1
            attrs += f' id="button-art-{key}-{counter[0]}"'
        safe = escape(text,quote=True)
        attrs += f' aria-label="{safe}" title="{safe}"'
        return f'<button{attrs}><span class="button-art-label" aria-hidden="true"></span>{match.group(4)}'
    result = button_pattern.sub(replace_button,source)
    if result != source: html_path.write_text(result,encoding="utf-8")

for text in DYNAMIC_LABELS:
    key = image_key(text)
    size = (456,80) if text in {"\u30ed\u30c3\u30af","\u30ed\u30c3\u30af\u89e3\u9664","Lock","Unlock"} else (456,88)
    paint_button(text,size).save(asset_root/f"{key}.png")
    paint_button(text,size,active=True).save(asset_root/f"{key}-active.png")
for action,text in (("save","\u4fdd\u5b58"),("load","\u8aad\u8fbc")):
    paint_button(text,(232,72)).save(asset_root/f"control-{action}.png")
    paint_button(text,(232,72),active=True).save(asset_root/f"control-{action}-active.png")

css_path = ui_root / "shared.css"
css = css_path.read_text(encoding="utf-8")
css = re.sub(r"\n?/\* Static button labels are baked[\s\S]*$","",css)
rules = ["\n/* Static button labels are baked into PNG button artwork. */"]
for path in sorted(asset_root.glob("*.png")):
    if path.stem.endswith("-active") or path.stem.startswith("control-"): continue
    key = path.stem
    rules.append(f'.art-{key} {{ background-image:url("ui/button-art/{key}.png"); background-size:100% 100%; border-color:transparent; color:transparent; }}')
    if (asset_root/f"{key}-active.png").is_file(): rules.append(f'.art-{key}:hover, .art-{key}:focus-visible {{ background-image:url("ui/button-art/{key}-active.png"); }}')
css_path.write_text(css.rstrip()+"\n"+"\n".join(rules)+"\n",encoding="utf-8")
print(f"Generated image-based labels for the UI in {ui_root}")
