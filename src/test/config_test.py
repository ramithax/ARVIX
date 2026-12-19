
from src.config import get_settings

def test_settings():
    settings = get_settings()

    print("\n========== ARVIX CONFIGURATION ==========")

    print(f"AWS Region          : {settings.aws_region}")
    print(f"AWS Access Key      : {'Configured' if settings.aws_access_key_id else 'Missing'}")
    print(f"AWS Secret Key      : {'Configured' if settings.aws_secret_key else 'Missing'}")
    print(f"S3 Bucket           : {settings.s3_bucket or 'Not configured'}")
    print(f"Database URL        : {'Configured' if settings.database_url else 'Missing'}")

    print(f"Embedding Model     : {settings.bedrock_embed_model}")
    print(f"Chat Model          : {settings.bedrock_chat_model}")
    print(f"Embedding Dimension : {settings.embed_dim}")

    print(f"Pinecone API Key    : {'Configured' if settings.pinecone_api_key else 'Missing'}")
    print(f"Pinecone Index      : {settings.pinecone_index_name}")
    print(f"Pinecone Region     : {settings.pinecone_region}")

    print(f"Min Relevance       : {settings.min_relevance}")
    print(f"HITL Enabled        : {settings.hitl_enabled}")
    print(f"Memory Turns        : {settings.memory_turns}")

    print("=========================================")

    assert settings.aws_region
    assert settings.embed_dim == 1024
    assert settings.memory_turns > 0

    print("\nConfiguration test passed!")

if __name__ == "__main__":
    test_settings()
