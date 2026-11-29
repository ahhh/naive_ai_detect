/*
 * samples.js — example texts for the "Try a sample" buttons and the tests.
 * The AI-style samples were written by hand to exercise the rules; they are
 * not real model outputs.
 */
(function (root) {
  "use strict";

  // Encode ASCII as invisible Unicode tag characters (used for the hidden-text demo).
  const toTags = (s) => [...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");

  const SAMPLES = {
    human: {
      label: "Casual human",
      text: `We drove up to the lake on Saturday, mostly because Dad insisted the fish would be biting. They weren't. Mom read her mystery novel in the car with the heater on while the rest of us stood on the dock, freezing. Around two my brother hooked something huge. Tire.

Honestly it was the highlight of the day. He wanted to keep it.

On the way home we stopped at that diner by the highway, the one with the pie case that spins. I got cherry. It was fine, a little too sweet, but after six hours of nothing I'd have eaten the napkin. Dad says we're going back next month. I'll believe it when I see it, though I suppose I'll probably go anyway because somebody has to drive.`,
    },
    essay: {
      label: "AI-style essay",
      text: `In today's fast-paced digital landscape, effective communication plays a crucial role in organizational success. It's important to note that collaboration is not simply about sharing information — it's about building trust, fostering innovation, and creating meaningful connections.

Rather than relying on outdated processes, forward-thinking teams leverage robust tools to streamline their workflows. Together, these practices create a dependable foundation for sustainable growth. This adds another layer of resilience, allowing organizations to navigate the complexities of change.

Looking ahead, the most successful companies will be those that embrace thoughtful, holistic strategies. Whether you're a startup founder or an enterprise leader, the path forward is clear: invest in your people, empower your teams, and unlock the full potential of your organization.

In conclusion, communication is a testament to the power of human connection. By prioritizing clarity, empathy, and adaptability, leaders can ensure their teams thrive in an ever-evolving world.`,
    },
    agent: {
      label: "Coding-agent reply",
      text: `Great question! Here's what I'll do: I'll first check the existing configuration, then update the parser.

## Summary

I've implemented the changes to \`config.ts\` and I've verified that the tests pass. Here's what I changed:

- **Parser:** Added support for nested keys
- **Validation:** Tightened the type checks
- **Docs:** Updated the README

This isn't just a refactor — it's a foundation for the plugin system.

## Next steps

If you'd like, I can also add integration tests. Let me know if you have any questions!`,
    },
    code: {
      label: "AI-style Python",
      text: `import requests

# Define the API endpoint
API_URL = "https://api.example.com/data"
API_KEY = "your_api_key_here"  # Replace with your actual API key

def fetch_data(endpoint):
    """
    Fetches data from the specified API endpoint.

    Args:
        endpoint (str): The API endpoint to fetch data from.

    Returns:
        dict: The JSON response from the API.
    """
    # Step 1: Set up the request headers
    headers = {"Authorization": f"Bearer {API_KEY}"}

    try:
        # Step 2: Make the request to the API
        response = requests.get(endpoint, headers=headers)
        response.raise_for_status()
        print("✅ Data fetched successfully!")
        return response.json()
    except Exception as e:
        print(f"Error: {e}")
        return None

# Example usage
if __name__ == "__main__":
    data = fetch_data(API_URL)
    # In a real application, you would process the data here.
    print(data)`,
    },
    hidden: {
      label: "Hidden characters",
      text:
        "This paragraph looks perfectly normal.​ It contains a zero-width space, a non-breaking space, " +
        "and a narrow no-break space. There is also a hidden message right here:" +
        toTags("this text was tracked") +
        " — you can't see it, but it's there. Finally, a right-to-left override: ‮abc‬.",
    },
  };

  if (typeof module === "object" && module.exports) module.exports = { SAMPLES };
  else root.AIDetectSamples = { SAMPLES };
})(typeof globalThis !== "undefined" ? globalThis : this);
