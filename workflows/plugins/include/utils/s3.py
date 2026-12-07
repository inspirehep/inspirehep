import json
import uuid
from urllib.parse import urlparse

from airflow.providers.amazon.aws.hooks.s3 import S3Hook
from airflow.sdk import Variable
from botocore.exceptions import ClientError


class S3JsonStore:
    def __init__(self, aws_conn_id="s3_conn", bucket_name=None):
        self.aws_conn_id = aws_conn_id
        self._bucket_name = bucket_name
        self._hook = None

    @property
    def hook(self):
        if self._hook is None:
            self._hook = S3Hook(aws_conn_id=self.aws_conn_id)
        return self._hook

    @property
    def bucket_name(self):
        if self._bucket_name is None:
            self._bucket_name = self.hook.service_config.get(
                "bucket_name"
            ) or Variable.get("s3_bucket_name")
        return self._bucket_name

    def parse_s3_url(self, url):
        bucket, key = urlparse(url).path.lstrip("/").split("/", 1)
        return bucket, key

    def initialize(self):
        _ = self.hook
        _ = self.bucket_name

    def read_object(self, key, bucket_name=None):
        bucket = bucket_name or self.bucket_name
        content = self.hook.get_key(key, bucket_name=bucket).get()
        return json.loads(content["Body"].read().decode("utf-8"))

    def write_object(self, data, key=None, bucket_name=None, overwrite=True):
        bucket = bucket_name or self.bucket_name
        object_key = key or str(uuid.uuid4())
        self.hook.load_string(
            json.dumps(data),
            key=object_key,
            bucket_name=bucket,
            replace=overwrite,
        )
        return object_key

    def write_workflow(self, workflow_data, bucket_name=None, filename="workflow.json"):
        key = f"{workflow_data['id']}/{filename}"
        self.write_object(
            workflow_data,
            bucket_name=bucket_name,
            key=key,
            overwrite=True,
        )
        return key

    def read_workflow(self, workflow_id, bucket_name=None, filename="workflow.json"):
        key = f"{workflow_id}/{filename}"
        return self.read_object(key=key, bucket_name=bucket_name)

    def set_flag(self, flag, value, workflow_id, bucket_name=None):
        key = f"{workflow_id}/flags.json"
        try:
            flags = self.read_object(key=key, bucket_name=bucket_name)
        except ClientError as error:
            if error.response["Error"]["Code"] not in {"404", "NoSuchKey"}:
                raise
            flags = {}
        flags[flag] = value
        self.write_object(flags, key=key, bucket_name=bucket_name, overwrite=True)

    def get_flag(self, flag, workflow_id, bucket_name=None):
        key = f"{workflow_id}/flags.json"
        flags = self.read_object(key=key, bucket_name=bucket_name)
        return flags.get(flag)

    def set_flags(self, flags_dict, workflow_id, bucket_name=None):
        key = f"{workflow_id}/flags.json"
        self.write_object(
            flags_dict,
            bucket_name=bucket_name,
            key=key,
            overwrite=True,
        )

    def get_default_bucket_name(self):
        return self.bucket_name or self.hook.get_bucket().name

    def move_all_files_for_subdirectory(self, prefix, src_bucket, dest_bucket):
        prefix_keys = self.hook.list_keys(src_bucket, prefix)
        for file_key in prefix_keys:
            self.hook.copy_object(
                source_bucket_key=file_key,
                dest_bucket_key=file_key,
                source_bucket_name=src_bucket,
                dest_bucket_name=dest_bucket,
            )
        self.hook.delete_objects(keys=prefix_keys, bucket=src_bucket)

    def key_to_s3_url(self, key, bucket_name=None):
        s3_host = self.hook.conn.meta.endpoint_url
        return f"{s3_host}/{bucket_name or self.bucket_name}/{key}"

    def cleanup_prefix(self, prefixes, bucket_name=None):
        """Delete all keys matching the given prefixes.

        A prefix may contain '*' wildcards (e.g. 'wf_id/*.tar.gz')
        """
        bucket = bucket_name or self.bucket_name
        for prefix in prefixes:
            keys_to_delete = self.hook.list_keys(bucket, prefix, apply_wildcard=True)
            if keys_to_delete:
                self.hook.delete_objects(keys=keys_to_delete, bucket=bucket)
