import os
import json
import boto3
from dotenv import load_dotenv

load_dotenv()

client = boto3.client(
    "bedrock-runtime",
    region_name=os.getenv("AWS_REGION"),
    aws_access_key_id=os.getenv("AWS_ACCESS_KEY_ID"),
    aws_secret_access_key=os.getenv("AWS_SECRET_KEY")
    )


embedding_response = client.invoke_model(
    modelId = os.getenv("BEDROCK_EMBED_MODEL"),
    body = json.dumps({
        "inputText": "Hello amazon",
        "dimensions": 1024,
        "normalize": True
    }),
    contentType= "application/json",
    accept="application/json"
)

embedding_data = json.loads(
    embedding_response["body"].read()
)

print("Embedding dimentions: ", len(embedding_data["embedding"]))


chat_response = client.converse(
    modelId=os.getenv("BEDROCK_CHAT_MODEL"),
    messages=[
        {
            "role": "user",
            "content": [
                {
                    "text": "Explain RAG in one sentence."
                }
            ]
        }
    ],
    inferenceConfig={
        "maxTokens": 200,
        "temperature": 0.7
    }
)

print(
    "Nova Response:",
    chat_response["output"]["message"]["content"][0]["text"]
)