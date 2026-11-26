"""A PEG-based query parser for INSPIRE."""

from inspirehep.search.query_parser import config
from inspirehep.search.query_parser.parsing_driver import parse_query

__all__ = ["config", "parse_query"]
