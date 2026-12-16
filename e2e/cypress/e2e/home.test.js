describe("Home Page", () => {
  it("scrolls to How to Search section on button click", () => {
    cy.on("uncaught:exception", () => {
      return false;
    });
    cy.registerRoute();
    cy.visit("/");
    cy.waitForRoute();

    cy.get('[data-testid="scroll-button"]').click();
    cy.get('[data-testid="how-to-search"]').should("be.visible");
  });
});

describe("News and Updates", () => {
  it("renders 3 latest blog posts", () => {
    cy.on("uncaught:exception", () => {
      return false;
    });
    const posts = [1, 2, 3].map((id) => ({
      id,
      link: `https://blog.inspirehep.net/post-${id}/`,
      title: { rendered: `Blog post ${id}` },
      excerpt: { rendered: `<p>Excerpt ${id}</p>` },
      date: "2025-01-01T00:00:00",
    }));
    cy.intercept("GET", "https://blog.inspirehep.net/wp-json/wp/v2/posts*", {
      statusCode: 200,
      body: posts,
    }).as("blogPosts");
    cy.registerRoute();
    cy.visit("/");
    cy.waitForRoute();
    cy.wait("@blogPosts");
    cy.waitForLoading();

    cy.get('[data-testid="news-post"]').should("have.length", 3);
  });
});
