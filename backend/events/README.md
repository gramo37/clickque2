# Sample Lambda events

Example events for `app/lambda_handler.handler`. SQS delivers `body` as a JSON **string**, never an object.

| File | What it is | Handler result |
| --- | --- | --- |
| `retry.json` | `{"photo_id": 42}`, as the API sends for confirmed uploads, retries and the sweep | Always (re)processes photo 42 |
| `sweep.json` | `{"sweep": true}`, as the EventBridge schedule sends every 10 minutes | Queues the last day's photos that were uploaded but never queued |

Run one locally (needs `DATABASE_URL` and the ONNX models):

```
python -c "import json; from app.lambda_handler import handler; print(handler(json.load(open('events/retry.json')), None))"
```

Or paste a file's contents into the Lambda console as a test event.
