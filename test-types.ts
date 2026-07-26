import React from 'react';
class Foo extends React.Component<{foo: string}> {
  render() {
    return this.props.foo;
  }
}
