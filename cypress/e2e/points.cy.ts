const pointsSettings = {
  requestCost: 10,
  boostCost: 5,
  superBoostCost: 15,
};

describe('Points', () => {
  beforeEach(() => {
    cy.loginAsAdmin();
    cy.viewport(1280, 800);
  });

  const stubPoints = () => {
    cy.intercept('GET', '/api/v1/user/*/points', {
      ...pointsSettings,
      balance: -10,
    }).as('getPoints');
  };

  it('configures prices without a feature toggle', () => {
    cy.intercept('GET', '/api/v1/settings/points', pointsSettings).as(
      'getPointsSettings'
    );
    cy.intercept('POST', '/api/v1/settings/points', pointsSettings).as(
      'savePointsSettings'
    );
    cy.visit('/settings/points');
    cy.wait('@getPointsSettings');
    cy.get('#enabled').should('not.exist');
    cy.get('#requestCost')
      .should('not.be.disabled')
      .and('have.attr', 'inputmode', 'numeric');
    cy.get('#requestCost').should('have.class', 'short');
    cy.get('#requestCost').closest('.form-input-area').should('exist');
    cy.get('#requestCost').clear().type('-1').blur();
    cy.contains('Enter a whole number').should('be.visible');
    cy.contains('button', 'Save Changes').should('be.disabled');
    cy.get('#requestCost').clear().type('12');
    cy.contains('button', 'Save Changes').click();
    cy.wait('@savePointsSettings')
      .its('request.body')
      .should('deep.equal', { ...pointsSettings, requestCost: 12 });
  });

  it('shows the request cost and allows a movie request in overdraft', () => {
    stubPoints();
    cy.intercept('GET', '/api/v1/movie/438148*', (req) => {
      req.continue((res) => {
        delete res.body.mediaInfo;
      });
    }).as('getMovie');
    cy.fixture('requests.json').then((fixture) => {
      cy.intercept('POST', '/api/v1/request', {
        statusCode: 201,
        body: fixture.results[0],
      }).as('submitRequest');
    });
    cy.visit('/movie/438148');
    cy.wait(['@getMovie', '@getPoints']);
    cy.contains('button', /^Request$/).click();
    cy.get('[data-testid=points-cost]')
      .should('contain', 'Points cost: 10')
      .and('contain', '-20');
    cy.get('[data-testid=modal-ok-button]').should('not.be.disabled').click();
    cy.wait('@submitRequest').its('request.body.mediaId').should('eq', 438148);
  });

  it('permits a Boost with a negative balance', () => {
    stubPoints();
    cy.fixture('requests.json').then((fixture) => {
      const requests = Cypress._.cloneDeep(fixture);
      requests.results = requests.results.slice(0, 1);
      requests.pageInfo.results = 1;
      requests.results[0].media.serviceId = 0;
      requests.results[0].media.externalServiceId = 50;
      cy.intercept('GET', '/api/v1/request?*', requests).as('getRequests');
      cy.intercept('GET', '/api/v1/request/101', requests.results[0]);
    });
    cy.intercept('GET', '/api/v1/request/boost?mediaId=201', []).as(
      'getBoosts'
    );
    cy.intercept('POST', '/api/v1/request/101/boost', {
      statusCode: 201,
      body: {
        id: 401,
        requestId: 101,
        is4k: false,
        isSuperBoost: false,
        status: 2,
        waitingForItem: false,
        canUpgrade: true,
      },
    }).as('submitBoost');
    cy.visit('/requests?filter=all');
    cy.wait(['@getRequests', '@getBoosts', '@getPoints']);
    cy.get('[data-testid=points-balance]').first().should('contain', '-10');
    cy.contains('button', /^Boost$/).click();
    cy.get('[data-testid=points-cost]')
      .should('contain', 'Points cost: 5')
      .and('contain', '-15');
    cy.get('[data-testid=modal-ok-button]').should('not.be.disabled').click();
    cy.wait('@submitBoost')
      .its('request.body')
      .should('deep.equal', { isSuperBoost: false });
  });

  it('shows transaction history and lets an administrator adjust a balance', () => {
    stubPoints();
    cy.intercept('GET', '/api/v1/user/*/points/transactions?*', {
      pageInfo: { results: 1, pages: 1, page: 1, pageSize: 25 },
      results: [
        {
          id: 1,
          userId: 1,
          amount: -10,
          type: 'charge',
          sourceType: 'request',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    }).as('getTransactions');
    cy.intercept('POST', '/api/v1/user/*/points/adjust', {
      statusCode: 201,
      body: { balance: 15 },
    }).as('adjustPoints');
    cy.visit('/profile');
    cy.wait('@getTransactions');
    cy.contains('Points history').should('be.visible');
    cy.contains('td', 'Charge').should('be.visible');
    cy.contains('button', 'Adjust points').click();
    cy.get('[data-testid=modal-ok-button]').should('be.disabled');
    cy.get('#pointsAmount').closest('.form-input-area').should('exist');
    cy.get('#pointsAmount').type('1.5');
    cy.get('[data-testid=modal-ok-button]').should('be.disabled');
    cy.get('#pointsAmount').clear().type('-25');
    cy.get('[data-testid=modal-ok-button]').should('not.be.disabled');
    cy.get('#pointsAmount').clear().type('25');
    cy.get('#pointsReason').closest('.form-input-area').should('exist');
    cy.get('#pointsReason').type('Manual award');
    cy.get('[data-testid=modal-ok-button]').click();
    cy.wait('@adjustPoints')
      .its('request.body')
      .should('deep.equal', { amount: 25, description: 'Manual award' });
  });

  it('shows the points balance without a public settings flag', () => {
    stubPoints();
    cy.visit('/');
    cy.wait('@getPoints');
    cy.get('[data-testid=points-balance]').should('contain', '-10');
  });
});
