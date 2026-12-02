import pytest
from inspirehep.factory import create_app


@pytest.fixture(scope="session")
def app():
    return create_app(TESTING=True, SERVER_NAME="localhost:5000")


@pytest.fixture(autouse=True)
def _app_context(app):
    with app.app_context():
        yield
