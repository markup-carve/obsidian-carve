# Contributing

Bug reports, ideas, and pull requests are welcome.

## Reporting a bug

Open an [issue](https://github.com/markup-carve/obsidian-carve/issues) with:

- the plugin version (Settings, Community plugins) and the Obsidian version;
- desktop or mobile, and the operating system;
- the view mode you were in: Reading, Source, Live split, or Visual;
- a short `.crv` snippet that shows the problem, what you expected, and what
  happened instead. A screenshot helps for anything visual.

If the problem is in Carve syntax itself rather than in Obsidian (a document
parses or renders the same wrong way everywhere), report it in the
[carve](https://github.com/markup-carve/carve) repository.

## Pull requests

1. Set up the plugin as described in the [development guide](docs/development.md).
2. Branch from `main` and keep each pull request to one change.
3. Add tests for new behavior and for bug fixes where you can.
4. Run `npm run test:all` before you push. CI runs the same checks on Node 20
   and 22.
5. Add a line under `## Unreleased` in `CHANGELOG.md` for any change a user
   would notice.
6. Update the README or `docs/reference.md` when you change a command, a
   setting, or how a feature behaves.
7. For changes to anything visible, add before and after screenshots to the
   pull request description.

Releases are cut by the maintainers through the release workflow. Please do
not bump versions or push tags in a pull request.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
