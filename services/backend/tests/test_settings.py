import pytest
from pydantic import ValidationError

from app.settings import UPLOAD_TOKEN_SECONDS, Settings


def test_import_does_not_require_env() -> None:
    # Importing app.settings must never validate the environment.
    import app.settings  # noqa: F401


def test_missing_required_values_fail_when_built(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("REDIS_URL", raising=False)
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.usefixtures("fake_env")
def test_secrets_are_masked_in_repr() -> None:
    settings = Settings(_env_file=None)

    assert "test-secret" not in repr(settings)
    assert "test-pass" not in repr(settings)
    assert settings.supabase_secret_key.get_secret_value() == "test-secret"


@pytest.mark.usefixtures("fake_env")
def test_jwt_issuer_is_kept_verbatim() -> None:
    assert Settings(_env_file=None).supabase_jwt_issuer == "http://supabase.test/auth/v1"


def test_missing_jwt_issuer_fails_when_built(
    monkeypatch: pytest.MonkeyPatch, fake_env: None
) -> None:
    monkeypatch.delenv("SUPABASE_JWT_ISSUER")
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.parametrize("name", ["SUPABASE_JWKS_URL", "SUPABASE_JWT_ISSUER"])
@pytest.mark.parametrize("value", ["", "not-a-url", "ftp://supabase.test/x", "file:///etc/passwd"])
def test_auth_urls_must_be_http(
    monkeypatch: pytest.MonkeyPatch, fake_env: None, name: str, value: str
) -> None:
    monkeypatch.setenv(name, value)
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.usefixtures("fake_env")
def test_cors_origins_default_to_none() -> None:
    assert Settings(_env_file=None).cors_origins == []


@pytest.mark.usefixtures("fake_env")
def test_cors_origins_are_split_on_commas(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5173, https://app.example.test ,")
    assert Settings(_env_file=None).cors_origins == [
        "http://localhost:5173",
        "https://app.example.test",
    ]


@pytest.mark.usefixtures("fake_env")
@pytest.mark.parametrize(
    "value",
    [
        "*",
        "http://localhost:5173,*",
        "localhost:5173",
        "ftp://app.example.test",
        "http://localhost:5173/app",
        "http://localhost:5173/",
        "http://localhost:5173?x=1",
        "http://",
        "HTTP://localhost:5173",
        "http://LocalHost:5173",
        "http://user@localhost:5173",
        "http://user:pw@localhost:5173",
        "http://localhost:abc",
        "http://localhost:99999",
        "http://localhost:",
        "http://localhost:80",
        "https://app.example.test:443",
        "http://*.example.test",
        "http://exa*mple.test",
    ],
)
def test_cors_origins_reject_wildcards_and_non_origins(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    monkeypatch.setenv("CORS_ORIGINS", value)
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.usefixtures("fake_env")
@pytest.mark.parametrize(
    "value", ["http://localhost:5173", "https://app.example.test", "https://app.example.test:8443"]
)
def test_cors_origins_accept_plain_origins(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    monkeypatch.setenv("CORS_ORIGINS", value)
    assert Settings(_env_file=None).cors_origins == [value]


@pytest.mark.usefixtures("fake_env")
def test_validation_errors_do_not_echo_the_value(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SUPABASE_JWKS_URL", "marker-not-a-url")
    with pytest.raises(ValidationError) as error:
        Settings(_env_file=None)

    assert "marker-not-a-url" not in str(error.value)


@pytest.mark.usefixtures("fake_env")
def test_rate_limits_have_defaults_and_do_not_trust_forwarded_for() -> None:
    settings = Settings(_env_file=None)

    assert settings.rate_limit_files_per_minute < settings.rate_limit_reads_per_minute
    assert settings.rate_limit_submits_per_minute < settings.rate_limit_scene_writes_per_minute
    assert settings.rate_limit_ip_per_minute > settings.rate_limit_reads_per_minute
    assert settings.trust_forwarded_for is False


@pytest.mark.usefixtures("fake_env")
def test_a_rate_limit_must_be_positive(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RATE_LIMIT_READS_PER_MINUTE", "0")

    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.usefixtures("fake_env")
def test_app_env_defaults_to_development_and_allows_plain_database_url() -> None:
    settings = Settings(_env_file=None)

    assert settings.app_env == "development"


@pytest.mark.usefixtures("fake_env")
def test_unknown_app_env_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "prod")  # a typo must not silently mean "development"

    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.usefixtures("fake_env")
@pytest.mark.parametrize("mode", ["require", "verify-ca", "verify-full"])
def test_production_accepts_a_database_url_that_enforces_tls(
    monkeypatch: pytest.MonkeyPatch, mode: str
) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DATABASE_URL", f"postgresql://u:test-pass@db.test:5432/app?sslmode={mode}")

    assert Settings(_env_file=None).app_env == "production"


@pytest.mark.usefixtures("fake_env")
def test_production_accepts_the_keyword_value_form(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv(
        "DATABASE_URL", "host=db.test dbname=app password=test-pass sslmode=verify-full"
    )

    Settings(_env_file=None)


@pytest.mark.usefixtures("fake_env")
@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:test-pass@db.test:5432/app",
        "postgresql://u:test-pass@db.test:5432/app?sslmode=disable",
        "postgresql://u:test-pass@db.test:5432/app?sslmode=allow",
        "postgresql://u:test-pass@db.test:5432/app?sslmode=prefer",
        "postgresql://u:test-pass@db.test:5432/app?sslmode=REQUIRE",
        "postgresql://u:test-pass@db.test:5432/app?sslmode=require&sslmode=disable",
        "host=db.test dbname=app password=test-pass",
        "not a database url",
    ],
)
def test_production_rejects_a_database_url_without_enforced_tls(
    monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DATABASE_URL", url)

    with pytest.raises(ValidationError, match="sslmode") as error:
        Settings(_env_file=None)

    assert "test-pass" not in str(error.value)


@pytest.mark.usefixtures("fake_env")
def test_the_sweep_defaults_leave_a_grace_longer_than_the_upload_token() -> None:
    settings = Settings(_env_file=None)

    assert settings.storage_sweep_grace_seconds > UPLOAD_TOKEN_SECONDS
    assert settings.storage_sweep_interval_seconds >= 60
    assert settings.storage_sweep_max_deletes > 0


@pytest.mark.usefixtures("fake_env")
def test_a_grace_that_does_not_outlast_the_upload_token_is_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # an upload to a signed URL can still be in flight while the token lives
    monkeypatch.setenv("STORAGE_SWEEP_GRACE_SECONDS", str(UPLOAD_TOKEN_SECONDS))

    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.usefixtures("fake_env")
@pytest.mark.parametrize("name", ["STORAGE_SWEEP_INTERVAL_SECONDS", "STORAGE_SWEEP_MAX_DELETES"])
def test_a_sweep_that_never_runs_or_never_deletes_is_refused(
    monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    monkeypatch.setenv(name, "0")

    with pytest.raises(ValidationError):
        Settings(_env_file=None)
