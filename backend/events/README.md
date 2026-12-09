# Sample Lambda events

Example SQS events for `app/lambda_handler.handler`. SQS delivers `body` as a JSON **string**, never an object.

| File | What it is | Handler result |
| --- | --- | --- |
| `s3_upload.json` | S3 `ObjectCreated:Put` for `uploads/7/42_abc123_My+Photo.jpg` | Processes photo 42, if its `original_key` is `uploads/7/42_abc123_My Photo.jpg` and it is not already `ready` |
| `retry.json` | `{"photo_id": 42}`, as the API sends for retries | Always reprocesses photo 42 |
| `s3_test_event.json` | `s3:TestEvent`, sent once when the S3 notification is set up | Does nothing |

S3 URL-encodes keys (a space becomes `+`); the handler decodes them with `unquote_plus`.

Run one locally (needs `DATABASE_URL` and the ONNX models):

```
python -c "import json; from app.lambda_handler import handler; print(handler(json.load(open('events/retry.json')), None))"
```

Or paste a file's contents into the Lambda console as a test event.
