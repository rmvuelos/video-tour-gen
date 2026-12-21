import logging
from collections.abc import Iterator

import pytest

import app.worker.analyze as analyze_module
from app.analyze.siglip2 import SigLIP2Classifier


class FakeModel:
    model_id = "fake"

    def __init__(self) -> None:
        self.warmed = 0

    def warm_up(self) -> None:
        self.warmed += 1

    def classify(self, image: bytes) -> None:
        return None


@pytest.fixture(autouse=True)
def fresh_cache() -> Iterator[None]:
    analyze_module._classifier.cache_clear()
    yield
    analyze_module._classifier.cache_clear()


def test_a_worker_process_loads_the_model_that_analyze_then_reuses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    built: list[FakeModel] = []

    def create() -> FakeModel:
        built.append(FakeModel())
        return built[-1]

    monkeypatch.setattr(analyze_module, "create_classifier", create)

    analyze_module._warm_up_classifier()

    assert analyze_module._classifier() is built[0]  # the cached instance, not a second load
    assert len(built) == 1 and built[0].warmed == 1


def test_without_a_model_the_warm_up_does_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(analyze_module, "create_classifier", lambda: None)

    analyze_module._warm_up_classifier()

    assert analyze_module._classifier() is None


def test_a_model_that_cannot_be_built_does_not_stop_the_worker(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    calls: list[int] = []

    def broken() -> FakeModel:
        calls.append(1)
        raise RuntimeError("WITH_MODEL is set but the SigLIP-2 model is not usable")

    monkeypatch.setattr(analyze_module, "create_classifier", broken)

    with caplog.at_level(logging.WARNING):
        analyze_module._warm_up_classifier()  # must not raise

    assert "warm" in caplog.text
    with pytest.raises(RuntimeError):  # not cached: analyze fails the job exactly as before
        analyze_module._classifier()
    assert len(calls) == 2


def test_a_model_that_fails_while_warming_up_does_not_stop_the_worker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class Failing(FakeModel):
        def warm_up(self) -> None:
            raise OSError("disk")

    monkeypatch.setattr(analyze_module, "create_classifier", Failing)

    analyze_module._warm_up_classifier()  # must not raise


def test_the_warm_up_runs_on_every_prefork_child_start() -> None:
    from celery import signals

    receivers = [r() for _, r in signals.worker_process_init.receivers]

    assert analyze_module._warm_up_classifier in receivers


def test_warm_up_of_the_real_classifier_loads_the_session(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    classifier = SigLIP2Classifier()
    loads: list[int] = []

    def load() -> bool:
        loads.append(1)
        return True

    monkeypatch.setattr(classifier, "_load", load)

    classifier.warm_up()

    assert loads == [1]
