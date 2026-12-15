namespace Narrarium.Sdk;

/// <summary>The book folder of a project inside a repository (see <see cref="BookConnectionProfile.Root"/>).</summary>
internal static class BookRoot
{
    public static string Normalize(string? root)
    {
        var value = (root ?? string.Empty).Replace('\\', '/').Trim('/');
        if (value.StartsWith("./", StringComparison.Ordinal))
        {
            value = value[2..].Trim('/');
        }

        if (value.Length > 0 && value.Split('/').Any(static part => part.Length == 0 || part == "." || part == ".."))
        {
            throw new InvalidOperationException($"The book root '{root}' is not a folder inside the repository.");
        }

        return value;
    }

    /// <summary>The documents under the root with the prefix stripped; without a root, all of them.</summary>
    public static List<TItem> Scope<TItem>(IEnumerable<TItem> items, string? root, Func<TItem, string> path, Func<TItem, string, TItem> withPath)
    {
        var prefix = Normalize(root);
        if (prefix.Length == 0)
        {
            return items.ToList();
        }

        return items
            .Select(item => (item, normalized: NarrariumDocumentPaths.NormalizeKeepingDots(path(item))))
            .Where(entry => entry.normalized.StartsWith(prefix + "/", StringComparison.Ordinal))
            .Select(entry => withPath(entry.item, entry.normalized[(prefix.Length + 1)..]))
            .ToList();
    }

    public static string RepositoryPath(string? root, string path)
    {
        var prefix = Normalize(root);
        var relative = NarrariumDocumentPaths.Normalize(path);
        return prefix.Length == 0 ? relative : $"{prefix}/{relative}";
    }

    /// <summary>
    /// A project is read through the profile's root: without one the snapshot would be an empty book next to the tooling. A repository with a <c>book.md</c> at its root and no
    /// <c>project.md</c> was never migrated to a project and is not read.
    /// </summary>
    public static void AssertForRepository(IEnumerable<string> paths, string? root, string where)
    {
        if (Normalize(root).Length > 0)
        {
            return;
        }

        var names = paths.Select(static path => NarrariumDocumentPaths.NormalizeKeepingDots(path)).ToList();
        if (names.Any(static path => string.Equals(path, "project.md", StringComparison.OrdinalIgnoreCase)))
        {
            throw new InvalidOperationException(
                $"{where} is a Narrarium project (project.md at the root): its books are in books/book_001, books/book_002, .... Set the profile's Root to the book folder, for example \"books/book_001\".");
        }

        if (names.Any(static path => string.Equals(path, "book.md", StringComparison.OrdinalIgnoreCase) || string.Equals(path, "saga.md", StringComparison.OrdinalIgnoreCase)))
        {
            throw new InvalidOperationException(
                $"{where} has a book at its root: it was never migrated to a project (a project has a project.md at the root and its books in books/book_001/...).");
        }
    }
}
