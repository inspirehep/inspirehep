from inspirehep.search.query_parser.parser import (
    Expression,
    InvenioKeywordQuery,
    Query,
    SimpleQuery,
    SimpleValue,
    Statement,
    Value,
)
from inspirehep.search.query_parser.utils.format_parse_tree import emit_tree_format


def test_format_parse_tree_handles_unicode_values():
    parse_tree = Query(
        [Statement(Expression(SimpleQuery(Value(SimpleValue("γ-radiation")))))]
    )
    assert emit_tree_format(parse_tree, verbose=True)


def test_format_parse_tree_handles_unicode_nodes():
    parse_tree = Query(
        [
            Statement(
                Expression(
                    SimpleQuery(
                        InvenioKeywordQuery(
                            "unicode-keyword-φοο", Value(SimpleValue("γ-radiation"))
                        )
                    )
                )
            )
        ]
    )
    assert emit_tree_format(parse_tree, verbose=True)
