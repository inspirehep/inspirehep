"""Encapsulates visitor pattern logic."""

import re

# #### Used for converting a class name to snake case ####
first_cap_re = re.compile("(.)([A-Z][a-z]+)")
all_cap_re = re.compile("([a-z0-9])([A-Z])")


def camel_to_snake_case(name):
    s1 = first_cap_re.sub(r"\1_\2", name)
    return all_cap_re.sub(r"\1_\2", s1).lower()


class Visitor:
    def visit(self, node, *args, **kwargs):
        method_name = f"visit_{camel_to_snake_case(type(node).__name__)}"
        visitor_method = getattr(self, method_name)
        return visitor_method(node, *args, **kwargs)
