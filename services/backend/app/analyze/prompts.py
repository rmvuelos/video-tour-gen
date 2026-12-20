"""Zero-shot prompts of the room classifier. Stdlib only: the model export (build stage) and the
runtime import this one file, so the rows of the text embeddings and the types never drift."""

# `other` is never predicted (D-37). Order = row order of text_embeddings.npy.
NOUNS: dict[str, str] = {
    "living": "living room",
    "kitchen": "kitchen",
    "living_kitchen": "open-plan living room with a kitchen",
    "bedroom": "bedroom",
    "bathroom": "bathroom",
    "hallway": "hallway",
    "dining": "dining room",
    "office": "home office",
    "storage": "storage room",
    "terrace": "terrace",
}
TYPES: tuple[str, ...] = tuple(NOUNS)
TEMPLATES: tuple[str, ...] = (
    "a photo of a {}",
    "a photo of the {} of a home",
    "an interior photo of a {}",
)
