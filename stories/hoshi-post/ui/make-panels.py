"""Create simple UI panel assets. The illustration is kept unmodified."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent / 'assets'
root.mkdir(exist_ok=True)

def panel(name, width, height, fill, edge, radius=5):
    image = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, width-1, height-1), radius, fill=fill, outline=edge, width=1)
    draw.line((20, 3, width-20, 3), fill=(205, 175, 116, 65), width=1)
    image.save(root / name)

panel('dialog-panel.png', 1184, 170, (7, 15, 25, 246), (107, 99, 74, 210))
panel('nameplate.png', 188, 34, (14, 25, 35, 255), (110, 100, 74, 210))
panel('choice.png', 820, 48, (13, 24, 35, 250), (73, 88, 99, 255))
panel('choice-active.png', 820, 48, (45, 48, 41, 255), (205, 175, 116, 255))
