"""Optional DeepEval smoke test. Requires requirements-ai.txt and OPENAI_API_KEY."""
import os
import pytest

pytestmark = pytest.mark.skipif(not os.getenv("OPENAI_API_KEY"), reason="OPENAI_API_KEY is not configured")


def test_answer_relevancy_example():
    from deepeval import assert_test
    from deepeval.metrics import AnswerRelevancyMetric
    from deepeval.test_case import LLMTestCase

    test_case = LLMTestCase(
        input="What does RAG stand for?",
        actual_output="Retrieval-Augmented Generation combines retrieval of relevant information with language generation.",
        retrieval_context=["RAG stands for Retrieval-Augmented Generation."]
    )
    assert_test(test_case, [AnswerRelevancyMetric(threshold=0.7)])
