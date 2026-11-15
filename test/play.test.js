const assert = require("node:assert/strict");
const { test } = require("node:test");

const { chooseMode } = require("../src/commands/play");

for (const mode of ["normal", "custom"]) {
  test(`/play transmet le choix du mode ${mode}`, async () => {
    const updated = [];
    const interaction = {
      user: { id: "owner" },
      async reply(payload) {
        assert.equal(payload.flags, 64);
        assert.equal(payload.components[0].components.length, 2);
        return {
          async awaitMessageComponent({ filter }) {
            const selection = {
              customId: `gnosia:play:${mode}`,
              user: { id: "owner" },
              async update(payload) {
                updated.push(payload);
              },
            };
            assert.equal(filter(selection), true);
            return selection;
          },
        };
      },
    };

    assert.equal(await chooseMode(interaction), mode);
    assert.equal(updated.length, 1);
    assert.deepEqual(updated[0].components, []);
  });
}

test("/play ne lance pas de partie si le choix du mode expire", async () => {
  const edited = [];
  const interaction = {
    user: { id: "owner" },
    async reply() {
      return {
        async awaitMessageComponent() {
          throw new Error("expired");
        },
      };
    },
    async editReply(payload) {
      edited.push(payload);
    },
  };

  assert.equal(await chooseMode(interaction), null);
  assert.match(edited[0].content, /expiré/);
});