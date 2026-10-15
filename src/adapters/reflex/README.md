The local JSX dialect is intended to serve as the semantic foundation for common work in Stellune.

Any common extension to the dialect must satisfy three admission rules:

1. **Semantic compression**  
   An extension must introduce a meaningful new definition or abstraction that simplifies reasoning about a recurring domain concept. It must not exist merely as shorter syntax for something already easy to express.

2. **Structural performance advantage**  
   A common extension must be strictly faster, or enable optimizations that are structurally unavailable or impractical in the equivalent hand-written implementation. Convenience alone is not enough to justify extending the language.

3. **Invalid states must be unrepresentable**  
   The dialect must forbid ambiguous, contradictory, incomplete, or otherwise invalid combinations whenever
