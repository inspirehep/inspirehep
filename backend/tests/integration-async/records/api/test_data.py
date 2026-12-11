import urllib.parse

import orjson
from helpers.providers.faker import faker
from helpers.utils import create_record_async, retry_test
from inspirehep.records.api.data import DataRecord
from inspirehep.records.api.literature import LiteratureRecord
from inspirehep.search.api import LiteratureSearch
from inspirehep.utils import get_inspirehep_url
from invenio_db import db
from invenio_search import current_search
from tenacity import stop_after_delay, wait_fixed


def test_data_facets_author_updated_literature(inspire_app, clean_celery_session):
    author1 = create_record_async("aut", faker.record("aut"))
    author2 = create_record_async("aut", faker.record("aut"))

    authors1 = [
        {
            "record": {
                "$ref": f"http://localhost:8000/api/authors/{author1['control_number']}"
            },
            "full_name": author1["name"]["value"],
        }
    ]
    authors_updated = authors1 + [
        {
            "record": {
                "$ref": f"http://localhost:8000/api/authors/{author2['control_number']}"
            },
            "full_name": author2["name"]["value"],
        }
    ]

    literature = create_record_async("lit", data={"authors": authors1})
    create_record_async("dat", data={"literature": [{"record": literature["self"]}]})

    @retry_test(stop=stop_after_delay(5), wait=wait_fixed(2))
    def test_initial_authors():
        with inspire_app.test_client() as client:
            response1 = client.get(
                f"/api/data?author={author1['control_number']}_{urllib.parse.quote(author1['name']['value'])}",
                headers={"Accept": "application/vnd+inspire.record.ui+json"},
            )
            response2 = client.get(
                f"/api/data?author={author2['control_number']}_{urllib.parse.quote(author2['name']['value'])}",
                headers={"Accept": "application/vnd+inspire.record.ui+json"},
            )
        response_data1 = orjson.loads(response1.data)
        response_data2 = orjson.loads(response2.data)
        assert response_data1["hits"]["total"] == 1
        assert (
            response_data1["hits"]["hits"][0]["metadata"]["authors"][0]["full_name"]
            == author1["name"]["value"]
        )
        assert response_data2["hits"]["total"] == 0

    test_initial_authors()

    literature_record = LiteratureRecord.get_record_by_pid_value(
        literature.control_number
    )
    literature["authors"] = authors_updated
    literature_record.update(dict(literature))
    db.session.commit()

    @retry_test(stop=stop_after_delay(5), wait=wait_fixed(2))
    def test_updated_authors():
        with inspire_app.test_client() as client:
            response1 = client.get(
                f"/api/data?author={author1['control_number']}_{urllib.parse.quote(author1['name']['value'])}",
                headers={"Accept": "application/vnd+inspire.record.ui+json"},
            )
            response2 = client.get(
                f"/api/data?author={author2['control_number']}_{urllib.parse.quote(author2['name']['value'])}",
                headers={"Accept": "application/vnd+inspire.record.ui+json"},
            )
        response_data1 = orjson.loads(response1.data)
        response_data2 = orjson.loads(response2.data)
        assert response_data1["hits"]["total"] == 1
        assert (
            response_data1["hits"]["hits"][0]["metadata"]["authors"][0]["full_name"]
            == author1["name"]["value"]
        )
        assert response_data2["hits"]["total"] == 1
        assert (
            response_data2["hits"]["hits"][0]["metadata"]["authors"][1]["full_name"]
            == author2["name"]["value"]
        )

    test_updated_authors()


def _get_dataset_links_from_es(literature_record):
    current_search.flush_and_refresh("records-hep")
    record_from_es = LiteratureSearch.get_record_data_from_es(literature_record)
    return orjson.loads(record_from_es["_ui_display"]).get("dataset_links")


def test_literature_reindexed_when_linked_data_record_changes(
    inspire_app, clean_celery_session
):
    literature = create_record_async("lit")
    other_literature = create_record_async("lit")

    @retry_test(stop=stop_after_delay(30), wait=wait_fixed(2))
    def assert_no_dataset_links_initially():
        assert _get_dataset_links_from_es(literature) is None
        assert _get_dataset_links_from_es(other_literature) is None

    assert_no_dataset_links_initially()

    data = create_record_async(
        "dat", data={"literature": [{"record": literature["self"]}]}
    )
    data_recid = data["control_number"]
    expected_links = [
        {
            "value": f"{get_inspirehep_url()}/data/{data_recid}",
            "description": data_recid,
        }
    ]

    @retry_test(stop=stop_after_delay(30), wait=wait_fixed(2))
    def assert_literature_has_dataset_link_after_create():
        assert _get_dataset_links_from_es(literature) == expected_links
        assert _get_dataset_links_from_es(other_literature) is None

    assert_literature_has_dataset_link_after_create()

    data_record = DataRecord.get_record_by_pid_value(data_recid)
    data_record.update(
        dict(data_record, literature=[{"record": other_literature["self"]}])
    )
    db.session.commit()

    @retry_test(stop=stop_after_delay(30), wait=wait_fixed(2))
    def assert_dataset_link_moved_after_repoint():
        assert _get_dataset_links_from_es(literature) is None
        assert _get_dataset_links_from_es(other_literature) == expected_links

    assert_dataset_link_moved_after_repoint()

    data_record = DataRecord.get_record_by_pid_value(data_recid)
    data_record.delete()
    db.session.commit()

    @retry_test(stop=stop_after_delay(30), wait=wait_fixed(2))
    def assert_dataset_link_removed_after_delete():
        assert _get_dataset_links_from_es(other_literature) is None

    assert_dataset_link_removed_after_delete()
