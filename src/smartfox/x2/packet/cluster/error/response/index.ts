/* eslint-disable @typescript-eslint/no-extraneous-class */

/**
 * Says the cluster had no game node to offer
 * @class
 */
export class LoadBalancerError {
  /**
   * A load balancer failure
   */
  public static of(): LoadBalancerError {
    return new LoadBalancerError()
  }
}
