import logging
from pathlib import Path
from typing import get_args

import pytest

import app.analyze.classifier as classifier_module
from app.analyze.classifier import HINT_TYPES, check_model_config, create_classifier, pick
from app.scene.models import RoomType


def test_the_hint_types_are_every_scene_room_type_but_other() -> None:
    assert set(HINT_TYPES) == set(get_args(RoomType)) - {"other"}
    assert len(HINT_TYPES) == len(set(HINT_TYPES))


def test_pick_returns_the_most_likely_type_with_its_softmax_share() -> None:
    types: tuple[RoomType, ...] = ("kitchen", "bedroom", "bathroom")

    assert pick([2.0, 0.0, 0.0], types) == ("kitchen", 0.79)
    assert pick([0.0, 3.0, 0.0], types) == ("bedroom", 0.91)


def test_pick_rounds_to_two_decimals() -> None:
    _, confidence = pick([0.3, 0.0], ("kitchen", "bedroom"))

    assert confidence == 0.57  # 0.574442...


def test_equal_logits_split_the_probability_evenly_and_pick_the_first() -> None:
    assert pick([1.0, 1.0, 1.0, 1.0], ("living", "kitchen", "bedroom", "hallway")) == (
        "living",
        0.25,
    )


def test_pick_does_not_overflow_on_huge_logits() -> None:
    assert pick([1000.0, 0.0], ("office", "storage")) == ("office", 1.0)
    assert pick([-1000.0, -1010.0], ("office", "storage")) == ("office", 1.0)


TWO: tuple[RoomType, ...] = ("kitchen", "bedroom")


@pytest.mark.parametrize(
    ("logits", "types"),
    [([], ()), ([1.0], TWO), ([float("nan"), 0.0], TWO), ([float("inf"), 0.0], TWO)],
)
def test_pick_refuses_input_it_cannot_score(
    logits: list[float], types: tuple[RoomType, ...]
) -> None:
    with pytest.raises(ValueError):
        pick(logits, types)


@pytest.fixture(autouse=True)
def fresh_warning(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(classifier_module, "_warned", False)


@pytest.mark.parametrize("value", [None, "0", ""])
def test_without_a_model_there_is_no_classifier_and_one_warning(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture, value: str | None
) -> None:
    if value is None:
        monkeypatch.delenv("WITH_MODEL", raising=False)
    else:
        monkeypatch.setenv("WITH_MODEL", value)

    with caplog.at_level(logging.WARNING, logger=classifier_module.__name__):
        assert create_classifier() is None
        assert create_classifier() is None

    assert [r.levelno for r in caplog.records] == [logging.WARNING]


def test_asking_for_a_model_that_is_not_installed_fails_loudly(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr("app.analyze.siglip2.MODEL_DIR", tmp_path)
    monkeypatch.setenv("WITH_MODEL", "1")

    with pytest.raises(RuntimeError, match="WITH_MODEL"):
        create_classifier()


def test_the_worker_check_passes_without_a_model_and_refuses_one_that_is_missing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr("app.analyze.siglip2.MODEL_DIR", tmp_path)
    monkeypatch.delenv("WITH_MODEL", raising=False)
    check_model_config()
    monkeypatch.setenv("WITH_MODEL", "0")
    check_model_config()

    monkeypatch.setenv("WITH_MODEL", "1")
    with pytest.raises(RuntimeError, match="WITH_MODEL"):
        check_model_config()
